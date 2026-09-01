# Architecture

> Technical architecture of **Morphable** — the open-source motion-design desktop application built with Tauri v2, React, and Konva.

---

## High-Level Overview

Morphable is a **hybrid desktop application** that merges the performance of a native Rust process with the flexibility of a modern web-based UI. The result is a motion-graphics editor that runs entirely offline, reads and writes directly to the local filesystem, and exports broadcast-quality video without ever touching a remote server.

```
┌───────────────────────────────────────────────────────┐
│                  Tauri Shell (Rust)                    │
│  Windowing · Scoped Filesystem · IPC Bridge           │
│  FFmpeg Sidecar · Settings & Caches · .mrp Association │
└───────────────┬──────────────┬────────────────────────┘
                │   commands   │  events
┌───────────────▼──────────────▼────────────────────────┐
│             Frontend (TypeScript / React)              │
│ ┌──────────┐ ┌──────────┐ ┌───────────┐ ┌───────────┐ │
│ │ Launcher │ │  Editor  │ │  Export   │ │  Dialog   │ │
│ └──────────┘ └────┬─────┘ └───────────┘ └───────────┘ │
│                   │                                    │
│        ┌──────────▼──────────┐     ┌────────────────┐  │
│        │    Runtime Engine   │     │  Web Workers   │  │
│        │ Objects · Scenes ·  │     │ mux · WAV ·    │  │
│        │ Animations · Paths  │     │ peaks · SVG ·  │  │
│        └──────────┬──────────┘     │ snapshots      │  │
│                   │                └────────────────┘  │
│        ┌──────────▼──────────┐                          │
│        │  Canvas Renderer    │◄──── properties, panels  │
│        │   (Konva / HTML5)   │                          │
│        └─────────────────────┘                          │
│                                                         │
│  State: Zustand  │  Undo: Command Pattern  │ Dock: tabs │
└─────────────────────────────────────────────────────────┘
```

---

## 1 · The Rust Layer (Tauri v2)

**Location:** `src-tauri/`

The Rust backend is the native shell that wraps the web UI and provides privileged access to the operating system. It is intentionally thin — all domain logic lives in TypeScript — so the Rust layer acts purely as infrastructure. The code is split into focused modules:

| Module                    | Responsibility                                                              |
| ------------------------- | --------------------------------------------------------------------------- |
| `main.rs`                 | Plugin registration, managed state, single-instance routing, launch args     |
| `windowing.rs`            | `send_to_window`, `set_window_background`, editor window builder, borderless chrome |
| `settings.rs`             | App settings, dock layout and recent projects (atomic JSON files)            |
| `projects.rs`             | Pull-model delivery of OS-opened documents (`take_pending_project`)          |
| `scope.rs`                | Runtime filesystem/asset scope grants                                        |
| `paths.rs`                | Path validation and sanitisation — the security boundary                     |
| `durable.rs`              | Atomic writes (`.part` + fsync + rename) and bounded reads                   |
| `media.rs`                | Content-signature identification of media files (magic bytes)                |
| `peaks.rs`                | Waveform peak cache (`$APPDATA/peaks`)                                       |
| `easing.rs`               | Custom easing presets and curve-render cache (`$APPDATA/easing`)             |
| `export.rs`               | FFmpeg mux, export writes, mux cancellation                                  |
| `association.rs`          | `.mrp` file association (Windows registry; installer-managed elsewhere)      |
| `shell_open.rs`           | `open_url`, `open_in_explorer`                                               |
| `constants_parser.rs`     | Parsed at build time — see `build.rs` below                                  |
| `tests.rs`                | Unit tests exercising the private core of the modules above                  |

Plugins in use: `tauri-plugin-fs`, `-dialog`, `-shell`, `-clipboard-manager`, `-process`, `-single-instance`, and `-updater`. The updater consumes signed `latest.json` artifacts from the project's GitHub releases.

### 1.1 Build-Time Shared Constants (`build.rs`)

A handful of values must be known to both languages: the window labels the host validates against, the `.mrp` extension, its MIME type, the Windows ProgID, the mux-progress event name and the easing cache key separator. The frontend's `src/lib/core/constants.ts` is the **single source of truth** — `build.rs` parses those declarations and generates a Rust module (`shared_constants.rs`) that `main.rs` includes. If the generator cannot find a value, **the build fails** rather than producing a stale copy, so the two languages cannot drift.

### 1.2 Window Management

Tauri v2 manages a **multi-window architecture**. Each surface of the app is a separate `WebviewWindow` with its own HTML entry-point:

| Window           | Label              | Entry            | Purpose                              |
| ---------------- | ------------------ | ---------------- | ------------------------------------ |
| Launcher         | `launcher`         | `index.html`     | Project hub: create, open, settings  |
| Editor           | `editor`           | `editor.html`    | Main workspace                       |
| Export           | `export`           | `export.html`    | Export configuration & progress      |
| Project Settings | `projectsettings`  | `projectsettings.html` | Aspect ratio, duration, FPS   |
| Dialog           | `dialog`           | `dialog.html`    | Queued notices and questions         |

The **frontend builds its own windows** via the `WebviewWindow` API, importing their dimensions from `WINDOW_SIZES` in `constants.ts`. The host builds exactly one window itself: the editor when a project is double-clicked and there is no launcher to build it from (`build_editor_window`). Window labels are validated against `KNOWN_WINDOW_LABELS`.

The host also owns the **borderless window chrome**: windows are decoration-free with an in-webview title bar (`CustomMenuBar` hosts the drag region and min/max/close buttons). On Windows, a `WM_ERASEBKGND` subclass paints the resize edge with the theme colour — the frontend reports the resolved theme background via `set_window_background`, eliminating the white band that WebView2 otherwise flashes while dragging.

### 1.3 Inter-Window Communication (IPC)

- **`send_to_window`** — a generic Rust command that routes a JSON payload from any window to a named target window.
- Event names are centralised in `src/lib/core/constants.ts` (`WINDOW_EVENTS`) so emitter and listener always agree on the contract.
- Examples: `start-export`, `cancel-export`, `export-progress`, `export-complete`, `load-project`, `open-project`, `save-project-settings`, `refresh-projects`.

A recurring pattern is the **pull-model handshake** for data a new window needs: a window created hidden cannot reliably be *pushed* data (its listeners do not exist yet), so the new window *asks* once it has mounted. `take_pending_project`, `request-export-settings`, `request-project-settings` and `request-dialog-message` all exist for this reason. Questions posed through the dialog window are answered on per-question **unguessable reply channels** (`dialog-reply-<window>-<uuid>`), so a stray event cannot satisfy a confirmation the user never saw.

The **single-instance plugin** routes a project opened while the app is already running to the existing instance (focusing the editor/launcher, or opening the document); on macOS, `RunEvent::Opened` does the same for Finder-launched opens.

### 1.4 Filesystem & Persistence

All files the app writes itself go through `durable.rs::write_atomically` — write to `<name>.part`, `fsync`, rename into place — so a crash never leaves a half-written settings file or export looking authoritative. Reads of host-stored documents are size-bounded (16 MiB).

| Command                              | Description                                                              |
| ------------------------------------ | ------------------------------------------------------------------------ |
| `save_app_settings` / `load_app_settings` | `settings.json` in the OS app-config directory                      |
| `save_dock_layout` / `load_dock_layout`   | `panel-layout.json` — the editor's docked panel arrangement          |
| `save_recent_projects` / `load_recent_projects` | `recents.json` — the launcher's recent-projects list            |
| `peaks_cache_key` / `load_cached_peaks` / `save_cached_peaks` | Waveform peak cache keyed by a digest of path+size+mtime |
| `load_easing_presets` / `save_easing_preset` / `delete_easing_preset` | Custom easing presets                       |
| `list_easing_curve_cache` / `save_easing_curve_cache` / `purge_easing_curve_cache` | Rendered curve thumbnails on disk |
| `write_export_file`                  | Export destination write — raw IPC body, atomic rename (see §5)          |

The static Tauri scope is deliberately near-empty (export scratch directory and easing cache only). Everything else the frontend touches is granted **at runtime**, when the user chooses it — see §1.6.

### 1.5 Media Verification

The webview is treated as an untrusted caller, so a file's declared extension is a hint, not a fact. `verify_file_signature` reads a bounded 16-byte probe from disk and identifies PNG, JPEG, GIF, WebP, WAV, MP4 and friends by magic bytes; `identify_header_signature` does the same for drag-and-dropped `Blob` headers the frontend slices off and sends across. One signature table, in one language.

### 1.6 Scope & Security Model

`paths.rs` is the boundary every privileged command leans on: absolute paths only, no `..` traversal, canonicalised parents (resolving symlinks before they are trusted), refusal to write *through* a symlink, and Windows-specific name repair (`aux.mp4` becomes `aux_.mp4`; reserved device names, trailing dots/spaces and illegal characters are repaired on write and refused on read).

`scope.rs` turns user choices into grants on **both** the `fs` scope and the `asset:` protocol scope:

- `grant_known_projects` — at startup, opens the directories of every project in the recents list (filtered to real, grantable `.mrp` files; never a drive root) plus the one launched from the command line.
- `grant_project_scope` — opens a dialog-picked project's directory; refuses any path the webview cannot already reach.
- `grant_recent_project` — opens a recents entry's directory on demand and reports whether the file still exists (`Ok(false)` lets the launcher prune stale entries).
- `grant_asset_files` — opens the individual media files a project refers to, **per file** (a directory grant for `C:\clip.mp4` would be the drive), capped at 512 references.

### 1.7 FFmpeg Sidecar & Export Commands

A FFmpeg binary is registered as a Tauri **sidecar** (`externalBin: bin/ffmpeg`). The export pipeline invokes it to stream-copy an encoded video track together with a mixed WAV into the final container (`mux_export`); the mux runs detached and its child process is held in managed state (`MuxProcess`) so `cancel_mux` can kill it, and so it dies with the app on `RunEvent::Exit`. Progress streams to the export window as `mux-progress` events.

`write_export_file` accepts the encoded bytes as the **raw IPC body** with the destination in an `x-export-path` header — no JSON marshalling of megabytes — and performs the same atomic `.part`-rename write, returning the path actually used (a repaired name is reported to the user, not hidden).

FFmpeg binaries are **verified provenance**: `scripts/setup-ffmpeg.js` checks archive and binary SHA-256 digests against `scripts/ffmpeg-provenance.json` (pinned versions and immutable fetch URLs for all six shipped targets), refuses unpinned entries in CI, and records a provenance file beside the binary. The Windows and Linux builds come from the BtbN/FFmpeg-Builds GPL project; the macOS builds from Martin Riedl's build server — both GPL, both recorded with immutable fetch URLs and checksums in the manifest. The application never asks FFmpeg to encode video: frames are encoded in the webview via WebCodecs, and the sidecar only ever stream-copies and muxes. See `THIRD_PARTY_NOTICES.md` for licensing.

### 1.8 File Association (`.mrp`)

Declared in the bundle config (`fileAssociations`), with platform-specific machinery:

- **Windows** — runtime registration under `HKCU\Software\Classes` (no elevation, per-user, reversible): ProgID `Morphable.Project.1`, document icon, open command, additive `OpenWithProgids` listing. The registration check is *self-healing* (compares what is registered against what this build would write, and rewrites on mismatch). `file_association_status` distinguishes *registered* from *is the default* — `UserChoice` is read but never written. Shell is notified via `SHChangeNotify` so icons update without a sign-out.
- **NSIS installer hooks** (`nsis/hooks.nsh`) manage the association lifecycle on install/uninstall.
- **macOS** — declarative association with an `exportedType` UTI (`tauri.macos.conf.json`).
- **Linux** — Shared MIME database entry (`morphable-mime.xml`), desktop template and mimetype icons shipped in the `.deb`.

---

## 2 · The Runtime Engine

**Location:** `src/engine/`

The engine is the domain core of Morphable — a **resolution-independent scene graph** that knows nothing about rendering or UI.

### 2.1 Runtime Class (`Runtime.ts`)

A singleton class (per editor session) that extends `EventEmitter` and owns the document's
**scenes**. A project holds one or more scenes; each carries an identity and a canvas
(`id`, `name`, `x`/`y` on the shared workspace, `duration`, `aspectRatio`) plus four
collections of its own:

| Collection    | Type                          | Description                                           |
| ------------- | ----------------------------- | ----------------------------------------------------- |
| `objects`     | `Map<string, SceneObject>`    | Every scene object, ordered by z-index (insertion order) |
| `layers`      | `Map<number, Layer>`          | Named layers that group objects and control lock/visibility |
| `animations`  | `Animation[]`                 | All animation keyframes, sorted by delay for evaluation |
| `paths`       | `Map<string, PathObject>`     | Reusable motion paths (bezier, waypoints, function)   |

One scene is **active** at a time, and the four collections above are accessors onto it, so
every method that predates scenes reads and writes the active scene unchanged. Work that
genuinely spans the document reaches for the scene list explicitly, and is the exception:
identifier generation (object ids are unique document-wide, since selection, timeline tracks
and the command stack all name objects unqualified), evaluation (`seekAll` advances *every*
scene, so a scene's state at a time never depends on which scene is selected), and
serialisation.

Scene management: `getScenes()`, `getScene()`, `getActiveSceneId()`, `setActiveScene()`,
`addScene()`, `removeScene()` (which refuses the last scene), `updateScene()`, plus
`serializeScene()` / `restoreScene()` for undo.

**Key capabilities:**

- **CRUD for objects** — `spawn()`, `update()`, `remove()`, `restoreObject()` (undo support).
- **Animation pipeline** — `add()` creates an animation, `seekAll(time)` deterministically evaluates the entire stack at any millisecond, `resumeAll()` / `pauseAll()` control live playback via `requestAnimationFrame`, and `setAnimationsSuppressed()` powers Design mode (authored baseline, no animation applied).
- **Derived animation chaining** — `recalculateDerivedAnimations()` walks all animations for an object chronologically and auto-derives `from` values so consecutive animations chain without manual wiring.
- **State serialisation** — `getState()` / `setState()` produce a JSON-safe `RuntimeState` that constitutes the payload of the `.mrp` project file.
- **Event bus** — emits `object:created`, `object:updated`, `object:removed`, `animation:tick`, `animation:complete`, and `scene:load`.

### 2.2 Type System (`Types.ts`)

The engine's type surface defines:

- **9 object types:** `box`, `circle`, `text`, `image`, `svg`, `video`, `audio`, `shape`, `group`.
- **22 animation types:** `direct`, `waypoints`, `bezier`, `text`, `videoFreeze`, `scale`, `rotate`, `rotate3d`, `move`, `opacity`, `color`, `shadow`, `visibility`, `resize`, `cornerRadius`, `stroke`, `skew`, `volume`, `blur`, `backgroundBlur`, `backdropBlur`, `morph`.
- **3 gradient types:** `solid`, `linear`, `radial`.
- **12 blend modes:** `normal`, `multiply`, `screen`, `overlay`, `darken`, `lighten`, `color-dodge`, `color-burn`, `hard-light`, `soft-light`, `difference`, `exclusion`.
- **Composable text animations** — a `TextAnimSpec` authored from five vocabularies: mode (`in`/`out`), kind (`bounce`/`typewriter`/`snapping`/`mix`), resolution (`character`/`word`/`line`/`all`), direction (`up`/`down`/`left`/`right`) and order (`beginning`/`end`), plus timing, stagger, settle-from scale/rotation/colour and bounce shaping.
- **Export format types:** `mp4`, `webm`, `mov`.

### 2.3 EditorSyncManager (`EditorSyncManager.ts`)

The bidirectional bridge between the Runtime's data model and the Konva canvas:

- **`syncToRuntime()`** — when the user drags, rotates, or resizes a shape on the canvas, transform deltas are folded back into `ObjectProps` (baking scale into width/height, converting Konva's center-offset coordinates, etc.).
- **`syncFromRuntime()`** — when an animation ticks or a property is edited in the panel, the Runtime's state is projected onto Konva node attributes (position, fill, gradients, blur, shadows, text content, blend modes, corner radius).

### 2.4 Command Pattern (`engine/commands/`)

All mutations flow through an **undo/redo command stack** (`Command.ts` defines the interface plus `BatchCommand` for grouping, and a coalescing `mergeWith` hook collapses rapid-fire edits like slider drags into one undo entry):

| Command                          | Description                                        |
| -------------------------------- | -------------------------------------------------- |
| `AddObjectCommand`               | Spawns an object and records it for undo            |
| `DeleteObjectCommand`            | Removes an object, saving its index for restore     |
| `UpdatePropertyCommand`          | Single or batch property edits                      |
| `MoveObjectsCommand`             | Canvas drag — folds position deltas into object *and* animation targets |
| `ReorderObjectsCommand`          | Z-order changes                                     |
| `GroupObjectsCommand` / `UngroupObjectsCommand` | Group/ungroup with reparent rebase    |
| `PasteObjectsCommand`            | Paste/duplicate with full animation cloning         |
| `AddAnimationCommand` / `DeleteAnimationCommand` | Animation keyframes                 |
| `ConvertObjectTypeCommand`       | Type conversion (e.g. box → image)                  |
| `AddSceneCommand`, `DeleteSceneCommand`, `UpdateSceneCommand`, `MoveSceneCommand`, `DuplicateSceneCommand`, `ClampAnimationsCommand` | Scene lifecycle on the shared workspace |

---

## 3 · The Canvas Renderer

**Location:** `src/components/editor/canvas/`

### 3.1 Rendering Pipeline

Morphable renders to an **HTML5 `<canvas>` via Konva** (a 2D scene-graph library built on Canvas API):

```
Runtime seekAll(t)  →  EditorSyncManager.syncFromRuntime()  →  Konva Layer batchDraw()
```

The canvas is wrapped in a responsive `<Stage>` component that handles zoom-to-fit, pan, and DPR scaling. Scenes live on a shared workspace — each is drawn as a group with a header (`Name · 4s`), border and backdrop, positioned by its `x`/`y`. Editor furniture (grid, headers, audio icons) is named with constants (`SCENE_HEADER_NAME`, …) so the exporter can identify and exclude it.

### 3.2 Object Rendering (`EditorObject.tsx` · `EditorLayer.tsx`)

Each object type has a dedicated Konva render path inside `EditorObject.tsx` — the component uses `sceneFunc` custom renderers for:

- **Shapes** — SVG path data generated from `ShapePoint[]` with cubic bézier control handles, rendered via `ctx.beginPath() / bezierCurveTo()`.
- **Images / Videos / SVGs** — drawn as `Konva.Image` backed by `HTMLImageElement` or `HTMLVideoElement`, with custom `sceneFunc` for corner-radius clipping, shadow, and blur compositing.
- **Text** — `Konva.Text` with font loading, auto-resize modes (`horizontal`, `vertical`, `both`, `none`), composable text-animation rendering, and stroke-after-fill.

`EditorLayer` also owns **viewport-mode behaviour**: Preview mode suppresses editor chrome and interaction, Design mode shows the authored baseline with animation evaluation suppressed.

### 3.3 Transform Controls (`TransformControls.tsx`)

A `Konva.Transformer` attached to the selected node(s) provides resize handles, rotation, and multi-select bounding-box transforms. Handle hit metrics are computed in `src/lib/interaction/handleMetrics.ts`; snapping guides are computed in real time during drag operations.

### 3.4 Snapping System (`src/lib/interaction/snapping.tsx`)

Edge-to-edge and center-to-center snapping with configurable threshold (8 px). Produces visual `SnapGuide` lines that overlay the canvas during transforms; optional grid snapping comes from project settings.

---

## 4 · State Management

**Location:** `src/stores/`

State is managed with **Zustand** — a minimal, hook-based store library.

| Store               | Responsibility                                                        |
| ------------------- | --------------------------------------------------------------------- |
| `runtimeStore`      | Holds the live `Runtime` instance, object list, animation list, stage reference, playback state |
| `editorStore`       | UI state — selection, tool mode, staged animation params, clipboard, context menu, morph editing |
| `timelineStore`     | Timeline playhead, FPS, zoom, tracks, items, play/pause/stop/seek     |
| `projectStore`      | Project-level settings: aspect ratio, duration, FPS, background colours, file path |
| `historyStore`      | Undo/redo stack with command coalescing                               |
| `dockStore`         | Docked-panel layout tree, drag state, closed panels and their anchors; persisted via the host |
| `viewportStore`     | Canvas viewport state (pan/zoom), saved with the project              |
| `easingPresetStore` | User-saved custom easing presets, persisted via the host              |

### Store Synchronisation

Stores cross-reference each other through Zustand's `getState()`:

- `editorStore.selectObject()` syncs to `runtimeStore.setSelectedObject()`.
- `runtimeStore.addAnimation()` routes through `historyStore.executeCommand()`.
- `timelineStore.syncAnimations()` rebuilds timeline items from the runtime's animation list.

---

## 5 · The Export System

**Location:** `src/pages/Editor.tsx` (orchestration), `src/lib/export/` (encoding, muxing, capture), `src/lib/audio/` (mixing)

### 5.1 Pipeline Overview

Exports are **deterministic, offline renders** — not screen recordings:

1. Live playback is paused; the export format and audio presence select a pipeline (`resolveExportPipeline`).
2. For each frame: `runtime.seekAll(time)` positions all animations (videos are seeked and awaited via a registered `<video>` registry with seek-health timeouts), then `FrameCapture.renderFrame()` renders the Konva stage and copies it to a full-resolution output canvas.
3. The frame becomes a `VideoFrame` fed to a `VideoEncoder` (Web Codecs API) — **H.264 (AVC)** for MP4/MOV, **VP9** for WebM, using the device's hardware video encoders where the platform provides them — with codec/level support probed up front (`VideoEncoder.isConfigSupported`), even-dimension rounding, per-pixel bitrate (clamped 0.5–200 Mbps) and 2-second keyframe intervals.
4. Encoded chunks go to a **container muxer running in a Web Worker** (`containerMuxer.worker` wrapping `mp4-muxer` / `webm-muxer`, with a main-thread fallback) so muxing never competes with the frame loop.
5. Backpressure: encoder queue high-water 30 / low-water 10 chunks, with a reactive wait on the encoder's `dequeue` event, a 30-second stall timeout, and a verdict ordering that never mistakes a failed encoder for a drained queue.
6. Progress is reported to the export window every couple of frames; mux progress holds at a 95% floor until the container is final. Cancellation (`cancel-export`) aborts the audio mix, stops the frame loop and kills the FFmpeg child if one is running.

### 5.2 Container & FFmpeg Stage

- **MP4 and WebM** are finalised in-browser; FFmpeg is only involved when there is an audio track to mux in.
- **MOV** is always remuxed by FFmpeg from the encoded MP4 stream (`-c:v copy` — no re-encode; the WebCodecs pass has already produced the codec the container wants).
- When audio is present, the mixed WAV and the intermediate video are written to `<appData>/ffmpeg-work`, muxed (`-c:a aac -b:a 192k` for MP4/MOV, `-c:a libopus -b:a 128k` for WebM), and the result is renamed into place. Stale intermediates older than 12 hours are swept on each export.
- Direct writes (no-audio MP4/WebM) go through `write_export_file` — the whole export crosses as **raw IPC bytes** with the destination in a header, lands as a `.part` file and is renamed atomically; a Windows-invalid destination name is repaired and the *actual* path is reported back to the user.

### 5.3 Audio Pipeline

When the scene contains audio or video objects with sound:

1. Volume automation is pre-sampled at 20 Hz across the export range by replaying all volume-affecting animations.
2. `AudioMixer.mix()` decodes every audio source via Web Audio API, applies per-track delay, loop, start offset, stop-at, and gain envelope, then renders via `OfflineAudioContext`.
3. The mixed buffer is **WAV-encoded in a worker** (`audioEncoder.worker`, with a main-thread fallback) and written chunked to the scratch directory.
4. The FFmpeg sidecar muxes the video and WAV into the final output.

### 5.4 Resolution Independence

The renderer supports arbitrary output dimensions. `FrameCapture` accepts separate logical dimensions (the design canvas) and physical dimensions (the output file), upscaling the Konva stage to the target resolution — enabling 4K output from a 1080p canvas. A one-time taint check fails fast if the canvas cannot be read.

---

## 6 · The Frontend Surfaces

Vite builds five entry points (`vite.config.ts`): `index.html` (launcher), `editor.html`, `export.html`, `projectsettings.html`, `dialog.html`.

### 6.1 Launcher (`src/pages/Launcher.tsx`)

A project hub with two tabs:

- **Projects** — shows recent `.mrp` files with open, rename, and delete actions; every action on a recents entry asks the host to open its folder first (`grant_recent_project`).
- **Settings** — application preferences: theme (dark/light), auto-save and auto-save interval.

"Create project" opens a blank editor window; "Open Project" shows a native file dialog filtered to `.mrp`. On Windows the host re-registers the `.mrp` association at startup whenever the registry says something other than what this build would write (see §1.8).

### 6.2 Editor (`src/pages/Editor.tsx`)

The main workspace, composed of **dockable panels** rendered by the dock system (§6.5):

| Panel      | Content                                    | Default                          |
| ---------- | ------------------------------------------ | -------------------------------- |
| `viewport` | The Konva stage — scenes, objects, gizmos  | Center; cannot be closed         |
| `scene`    | Object list, drag-to-reorder, visibility/lock, grouping | Left of the viewport |
| `properties` | All object properties, appearance, animations | Right                        |
| `animate`  | Animation authoring                        | Tabbed beside `properties`       |
| `timeline` | Timeline tracks, playhead, animation bars  | Bottom                           |

The in-webview **menu bar** (`shell/CustomMenuBar.tsx`) provides File/Edit/Objects/View menus — including New Object, New Animation, Arrange, Panels (with dock checkmarks) and Snapping — doubles as the window drag region, and hosts min/max/close buttons on Windows/Linux. All menu items funnel into a single action dispatcher (`handleNativeMenuAction`) shared with the `useNativeMenu` event listener.

The editor registers raw event listeners for `load-project`, `start-export`, `cancel-export`, `request-export-settings` and `save-project-settings`, pulls OS-opened documents via `take_pending_project` (also accepting `?projectPath=`), guards unsaved work on close, and owns auto-save (`useAutoSave`).

### 6.3 Export Window (`src/pages/Export.tsx`)

A separate window that presents:

- Format selector: **MP4 / WebM / MOV**.
- Resolution presets and custom width/height.
- FPS selector (1–120).
- Quality slider (bitrate).
- Start/end range.
- Background colour picker.
- Audio toggle.
- Real-time progress bar with frame counter and cancellation.

### 6.4 Project Settings Window (`src/pages/ProjectSettings.tsx`)

Controls the project's defaults and the active scene's canvas:

- Aspect ratio presets (YouTube 1920×1080, TikTok 1080×1920, Instagram 1080×1080, Instagram Portrait 1080×1440).
- Canvas background and workspace background colours.
- Default FPS (15 / 25 / 30 / 60 / 120) and default duration in seconds.
- Grid snapping toggle and snap-guides toggle.

### 6.5 Dialog Window & Dock System

- **Dialogs** are a single reusable window driven by a **queue** (`dialogQueue`): notices do not block, questions resolve on unguessable reply channels, identical notices collapse, and taskbar attention flashes until the dialog is seen. Callers get `showDialogWindow` / `askDialogWindow` from `src/lib/platform/tauri.ts`.
- **The dock** (`src/components/dock/`, `src/lib/dock/dockLayout.ts`, `src/stores/dockStore.ts`) is a pure-function layout tree of splits and tab groups rendered with `react-resizable-panels`. Panels are dragged with raw pointer events over a 3×3 compass overlay; each panel body renders once into a persistent host element that is *moved* between slots, so a panel keeps its scroll, focus and live Konva context across drags. Closed panels remember their anchor; the layout persists (debounced, flushed on close) to `panel-layout.json` via the host.

---

## 7 · Support Libraries

**Location:** `src/lib/` — organised into domain folders:

| Folder        | Purpose (notable modules)                                                                        |
| ------------- | ------------------------------------------------------------------------------------------------ |
| `core/`       | App-wide constants (version, stage defaults, FPS bounds, aspect ratios, easing functions, window labels/events), colour helpers, blur resolution, dialog queue, deadline, property descriptors, unknown-key preservation |
| `animation/`  | Animation timing & metadata, clipboard, compatibility migration, motion blur, object-path motion & specs, path interpolation/recording/stretch, group timing |
| `audio/`      | `AudioMixer` (OfflineAudioContext mixing), scheduling, WAV encoding, worker clients (encode + peaks) |
| `easing/`     | 24 built-in curves + custom cubic-bézier solver (Newton-Raphson & bisection fallback), preset management, curve graph geometry, render cache |
| `export/`     | Encoder config probing & pipelines, worker container muxer client, FFmpeg muxing & scratch management, frame capture, backpressure, resolutions, seeds, visibility |
| `interaction/`| Snapping, marquee, drag offsets/snap, numeric entry & scrubbing, shortcuts & key binding, escape stack, group selection, staged targets, transform descriptions, handle metrics |
| `media/`      | Asset path resolution (portable ↔ absolute), file signatures, media sizing, missing-asset handling, video registry |
| `platform/`   | The Tauri bridge (`tauri.ts`), system clipboard, window theming, fullscreen, browser-shortcut blocking, CSP tests |
| `project/`    | `.mrp` container encode/decode, format versions, validation, settings, view state, recents, unsaved work, atomic writes, worker client |
| `scene/`      | Scene tree, serialization, migration, reordering, dimensions, memoisation, clipboard, hierarchy & reparent rebase, visibility, z-order |
| `shape/`      | Shape paths, presets, morphing, path sampling, shape spaces & transforms, ellipse, canvas paths |
| `spatial/`    | Anchor points, object/group bounds & transforms, 3D perspective & gizmo, object spaces, viewport math, world placement |
| `svg/`        | SVG parsing via `canvg`, SVG→shape conversion (offloaded to a worker), sanitisation, viewBox handling, paint overrides |
| `text/`       | Animation spec normalisation & timing, character rendering, font loading, text case, metrics, field clipboard |
| `timeline/`   | Frame grid, ticks, lanes, rows, snapping, media timing, video freeze, seek health |

### Web Workers (`src/workers/`)

Five module workers offload CPU-bound work from the UI thread, each with a client wrapper that degrades to a synchronous main-thread fallback when workers are unavailable (e.g. Node test runs):

| Worker                       | Job                                                            |
| ---------------------------- | -------------------------------------------------------------- |
| `containerMuxer.worker.ts`   | Finalises MP4/WebM containers (`mp4-muxer`/`webm-muxer`) during export |
| `audioEncoder.worker.ts`     | Encodes mixed PCM to WAV bytes for the export soundtrack       |
| `audioPeaks.worker.ts`       | Computes min/max waveform peak buckets from decoded PCM        |
| `projectSnapshot.worker.ts`  | JSON serialise/parse/`structuredClone` of large project graphs |
| `svgImport.worker.ts`        | Converts imported SVG markup into editable vector shapes       |

---

## 8 · Technology Stack

| Layer        | Technology                                                                      |
| ------------ | -------------------------------------------------------------------------------- |
| Native Shell | **Tauri v2** (Rust) — windowing, scoped filesystem, IPC, sidecar, updater, plugins (`fs`, `dialog`, `shell`, `clipboard-manager`, `process`, `single-instance`, `updater`) |
| UI Framework | **React 19** with TypeScript                                                    |
| Build Tool   | **Vite 7** with `@vitejs/plugin-react` (five HTML entry points)                 |
| Canvas       | **Konva 10** + `react-konva 19` — 2D HTML5 Canvas scene graph                   |
| State        | **Zustand 5** — lightweight reactive stores                                     |
| Styling      | **Tailwind CSS 4** with Radix UI primitives                                     |
| Video Encode | **Web Codecs API** (`VideoEncoder`) with H.264 / VP9 — hardware-accelerated where the platform provides it |
| Video Mux    | **mp4-muxer** / **webm-muxer** in a Web Worker + **FFmpeg** sidecar (remux/audio) |
| SVG Render   | **canvg** — SVG-to-Canvas rasteriser                                            |
| Audio        | **Web Audio API** (`OfflineAudioContext`) for multi-track mixing                |
| Docking      | **react-resizable-panels** + custom pointer-drag dock                           |
| DnD          | **@dnd-kit** (lists) + **react-dropzone** (asset import)                        |
| Icons        | **Lucide React**                                                                |
| Testing      | **Vitest 4** + jsdom; Rust unit tests via `cargo test`                          |

---

## 9 · Project File Format (`.mrp`)

A Morphable project is a single `.mrp` file — a **compressed container**, not plain JSON:

```
MRPK1:<base64( DEFLATE( json ) )>
```

- `MRPK1` is written when the Compression Streams API is available; `MRPK0` (uncompressed base64) is the fallback. Both forms — plus **legacy bare-JSON documents** — are read.
- An unknown magic/version is refused with a "newer container format" error rather than misparsed. The container is transport encoding only, **not encryption**.

The JSON payload carries the runtime document — scenes with their `objects`, `layers`, `paths` and `animations`, plus `metadata` (`created`, `modified`, `version`) — alongside:

- **Portable asset references** — media paths are rewritten relative to the project file where possible (absolute once they cannot be), and restored on load with the host converting them to displayable URLs.
- **Embedded SVG markup** (`svgSource`), sanitised on load.
- **Project settings and view state** — aspect ratio, FPS, colours, and the canvas viewport as last left.
- **Unknown-key preservation** — blocks the running build does not recognise are carried through save/load rather than dropped, so a project round-trips through older builds without losing data.

Loading is defensive and ordered: scope grant → container decode → version check (`readerTooOld`) → validation → unknown-key carryover → migration (`sceneMigration.ts` wraps pre-scene documents into a one-scene document named "Scene 1", branching on document shape rather than a version stamp) → asset grants → runtime state. Saving is atomic: the encoded container is written to `<name>.part` and renamed, so a reader never sees a half-written project.

---

## 10 · Data Flow Summary

```
User Action (click, drag, type)
         │
         ▼
   EditorStore / PropertyPanel
         │
         ▼
   Command (execute)  ───→  HistoryStore (push to undo stack)
         │
         ▼
   Runtime.update() / Runtime.add()
         │
         ▼
   Runtime emits 'object:updated' / 'animation:tick'
         │
         ▼
   EditorSyncManager.syncFromRuntime()
         │
         ▼
   Konva shape attributes updated  →  Layer.batchDraw()
         │
         ▼
   Canvas re-paints at 60 fps
```

Heavy off-thread paths bypass this loop by design: project serialisation and SVG import run in workers, waveform peaks are computed once and disk-cached by the host, and exports stream frames encoder → worker muxer → (optional FFmpeg sidecar) → atomic file write without blocking the UI.
