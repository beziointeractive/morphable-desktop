/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
export const APP_NAME = 'Morphable';
export const APP_VERSION = '26.1.0';

/**
 * Stands in for an animation id while a morph is still being staged in the
 * property panel and has no animation of its own yet.
 */
export const STAGING_MORPH_ID = 'staging';

export const DEFAULT_STAGE_WIDTH = 1920;
export const DEFAULT_STAGE_HEIGHT = 1080;

export const DEFAULT_FPS = 30;
export const MIN_FPS = 1;
export const MAX_FPS = 120;

export const DEFAULT_DURATION = 10000; // 10 seconds in ms

/**
 * Control points in a cubic bezier motion path.
 *
 * Fixed by `BezierPoints`, which is a four-tuple, so a seed that produces any
 * other number is not a bezier.
 */
export const BEZIER_CONTROL_POINTS = 4;

export const MS_PER_SECOND = 1000;

/** WebCodecs states a frame's timestamp and duration in microseconds. */
export const US_PER_MILLISECOND = 1000;

/**
 * Percent-to-fraction divisor.
 *
 * Every user-facing intensity in the editor is authored on a % slider and read
 * back into one, so the value is stored as 0-100 and divided exactly where it
 * is used. Here rather than beside any one feature: three of them had grown a
 * copy of it.
 */
export const PERCENT = 100;

/**
 * How deeply groups may nest.
 *
 * A ceiling rather than a design target: it bounds every parent-chain walk, so
 * a corrupt or hand-edited file cannot spin one of them forever, and it keeps
 * transform composition to a depth that stays comprehensible on screen.
 */
export const MAX_GROUP_DEPTH = 8;

/**
 * How far the canvas may be zoomed, as a multiplier on the fit-to-container
 * scale.
 *
 * Shared by the wheel handler and by the reader that restores a saved viewport,
 * so a project cannot reopen at a zoom the user could not have reached.
 */
export const CANVAS_MIN_ZOOM = 0.1;
export const CANVAS_MAX_ZOOM = 20;

/** The same, for the timeline ruler. */
export const TIMELINE_MIN_ZOOM = 0.5;
export const TIMELINE_MAX_ZOOM = 5;
/** One press of Zoom In or Zoom Out. */
export const TIMELINE_ZOOM_STEP = 0.5;

// ===== SHARED WITH THE NATIVE LAYER — begins =====
//
// The constants in this block are the single source of truth for values the
// Rust host also needs. `src-tauri/build.rs` parses them out of this file and
// generates a Rust module at build time, so the two languages cannot drift:
// changing a value here changes it on both sides, and a value the generator
// cannot find fails the build rather than silently producing a stale copy.
//
// It reads exactly seven declarations, and only these:
//
//   PROJECT_FILE_EXTENSION, PROJECT_FILE_MIME_TYPE, PROJECT_FILE_PROG_ID,
//   MUX_PROGRESS_EVENT, EASING_CACHE_KEY_SEPARATOR   — single-quoted scalars
//   WINDOW_LABELS, WINDOW_SIZES                      — object literals
//
// **Putting a constant between these markers does not make it shared.** Adding
// it to `build.rs` does. The block used to have no closing marker at all, which
// left the scene node names, the window *events* and the easing table sitting
// inside a promise that covers none of them — a reader adding an event here
// would have believed the generator was keeping the Rust side honest.
//
// Anything the generator does read must keep the literal single-quoted form —
// or, for a dimension, the bare number — that it expects. `constants.test.ts`
// asserts the shape.

/** Native file extension for a Morphable project, without the leading dot. */
export const PROJECT_FILE_EXTENSION = 'mrp';

/** MIME type registered with the operating system for project documents. */
export const PROJECT_FILE_MIME_TYPE = 'application/vnd.morphable.project';

/** Windows registry identifier for the project document class. */
export const PROJECT_FILE_PROG_ID = 'Morphable.Project.1';

/**
 * Event carrying mux progress from the host to the window that asked for it.
 *
 * Here because both sides had their own copy and the Rust one carried a comment
 * naming the other rather than importing it. Drift is silent in a way that
 * looks like nothing wrong: the host emits ticks nobody listens for, the export
 * bar sits at 95 through the whole mux and then jumps to complete. No error,
 * and the export succeeds.
 */
export const MUX_PROGRESS_EVENT = 'mux-progress';

/**
 * Separates the subject of a cached easing render from the signature of the
 * curve that produced it.
 *
 * Three copies before this: a Rust constant, a template literal that composed
 * keys, and a third `indexOf` that took them apart again. If they parted, the
 * two languages would disagree about which renders belong to which preset, a
 * purge would match nothing, and — since removing nothing is a success —
 * a deleted preset's images would stay on disk with nothing left to name them.
 */
export const EASING_CACHE_KEY_SEPARATOR = '__';

/** Tauri window labels — must match the labels used when each WebviewWindow is created. */
export const WINDOW_LABELS = {
  launcher: 'launcher',
  editor: 'editor',
  export: 'export',
  projectSettings: 'projectsettings',
  dialog: 'dialog',
} as const;

export type WindowLabel = typeof WINDOW_LABELS[keyof typeof WINDOW_LABELS];

/**
 * How big each window opens, in logical pixels.
 *
 * Here rather than at the four places that build the windows, because one of
 * them is not in this language. The host builds the editor itself when a
 * project is double-clicked, and it had drifted: 1400 wide against the
 * launcher's 1600, so the same project was 200px narrower depending on how it
 * was opened. The host reads these through `build.rs`; the three windows the
 * frontend builds import them from here.
 *
 * `minWidth` is a promise the window must be able to keep: a window built
 * narrower than its own minimum, and not resizable, can never be recovered by
 * the user — which a command that has since been deleted used to do. There is
 * a test on the host side asserting it cannot happen again.
 */
export const WINDOW_SIZES = {
  editorWidth: 1200,
  editorHeight: 680,
  editorMinWidth: 960,
  editorMinHeight: 540,
  exportWidth: 550,
  exportHeight: 600,
  projectSettingsWidth: 550,
  projectSettingsHeight: 600,
} as const;

// ===== SHARED WITH THE NATIVE LAYER — ends =====

/**
 * Konva node names shared between the viewport that draws a scene and the
 * export that captures it: the group placing a scene on the workspace, whose
 * offset the export neutralises so the captured region lands on the canvas, and
 * the scene header, which is editor furniture and must not reach the video.
 */
export const SCENE_CONTENT_NAME = 'scene-content';
export const SCENE_HEADER_NAME = 'scene-header';
export const SCENE_BORDER_NAME = 'scene-border';
/**
 * The scene's own opaque backdrop.
 *
 * Named so the export can repaint it. It covers the whole canvas, so the fill
 * the export dialog asks for was drawn underneath it and never seen.
 */
export const SCENE_BACKGROUND_NAME = 'scene-background';

/** What a scene paints behind its artwork when the project names no colour. */
export const DEFAULT_BACKGROUND_COLOR = '#000000';

/** Magic header written at the head of every project container. */
export const PROJECT_FILE_MAGIC = 'MRPK';

/** Cross-window IPC event names. Emitter and listener must agree, so they live here. */
export const WINDOW_EVENTS = {
  refreshProjects: 'refresh-projects',
  refreshAppSettings: 'refresh-app-settings',
  startExport: 'start-export',
  cancelExport: 'cancel-export',
  exportProgress: 'export-progress',
  exportComplete: 'export-complete',
  loadExportSettings: 'load-export-settings',
  /**
   * Sent by the export window once it can receive, for the same reason as
   * `requestProjectSettings`: a window created hidden cannot be handed its
   * contents until its own listener exists, and only it knows when that is.
   */
  requestExportSettings: 'request-export-settings',
  loadProjectSettings: 'load-project-settings',
  /**
   * Sent by the project settings window once it can receive.
   *
   * A window cannot be handed data at the moment it is created: the frontend
   * has not registered a listener yet, and anything emitted before it does is
   * dropped. Having the new window ask removes that race rather than hiding it
   * behind a delay — the same reason `take_pending_project` exists.
   */
  requestProjectSettings: 'request-project-settings',
  saveProjectSettings: 'save-project-settings',
  dialogMessage: 'dialog-message',
  /**
   * Sent by the dialog window once it can receive, for the same reason as
   * `requestProjectSettings`. It is the only one of the three that has to
   * work: a dialog is created hidden and shows itself when its message
   * arrives, so a message that never lands is a window nobody ever sees.
   */
  requestDialogMessage: 'request-dialog-message',
  loadProject: 'load-project',
  /**
   * Sent by the host when the operating system routes a project to an
   * already-running application (macOS `RunEvent::Opened`). The launcher
   * responds by opening that project the same way it opens one the user picks,
   * so a double-clicked document reaches the editor rather than dropping on the
   * floor because the app was already up. The choices and races are the ones
   * `openEditorWindow` already owns.
   */
  openProject: 'open-project',
} as const;

export type WindowEvent = typeof WINDOW_EVENTS[keyof typeof WINDOW_EVENTS];

export const EASING_FUNCTIONS = {
  linear: (t: number) => t,
  easeInQuad: (t: number) => t * t,
  easeOutQuad: (t: number) => t * (2 - t),
  easeInOutQuad: (t: number) => (t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t),
  easeInCubic: (t: number) => t * t * t,
  easeOutCubic: (t: number) => --t * t * t + 1,
  easeInOutCubic: (t: number) =>
    t < 0.5 ? 4 * t * t * t : (t - 1) * (2 * t - 2) * (2 * t - 2) + 1,
  easeInQuart: (t: number) => t * t * t * t,
  easeOutQuart: (t: number) => 1 - --t * t * t * t,
  easeInOutQuart: (t: number) =>
    t < 0.5 ? 8 * t * t * t * t : 1 - 8 * --t * t * t * t,
  easeInExpo: (t: number) => (t === 0 ? 0 : Math.pow(2, 10 * (t - 1))),
  easeOutExpo: (t: number) => (t === 1 ? 1 : 1 - Math.pow(2, -10 * t)),
  easeInOutExpo: (t: number) => {
    if (t === 0 || t === 1) return t;
    if (t < 0.5) return Math.pow(2, 20 * t - 10) / 2;
    return (2 - Math.pow(2, -20 * t + 10)) / 2;
  },
  easeInCirc: (t: number) => 1 - Math.sqrt(1 - t * t),
  easeOutCirc: (t: number) => Math.sqrt(1 - (t - 1) * (t - 1)),
  easeInOutCirc: (t: number) =>
    t < 0.5
      ? (1 - Math.sqrt(1 - 4 * t * t)) / 2
      : (Math.sqrt(1 - (-2 * t + 2) * (-2 * t + 2)) + 1) / 2,
  easeInBack: (t: number) => {
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return c3 * t * t * t - c1 * t * t;
  },
  easeOutBack: (t: number) => {
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  },
  easeInOutBack: (t: number) => {
    const c1 = 1.70158;
    const c2 = c1 * 1.525;
    return t < 0.5
      ? (Math.pow(2 * t, 2) * ((c2 + 1) * 2 * t - c2)) / 2
      : (Math.pow(2 * t - 2, 2) * ((c2 + 1) * (t * 2 - 2) + c2) + 2) / 2;
  },
  easeInElastic: (t: number) => {
    const c4 = (2 * Math.PI) / 3;
    return t === 0
      ? 0
      : t === 1
        ? 1
        : -Math.pow(2, 10 * t - 10) * Math.sin((t * 10 - 10.75) * c4);
  },
  easeOutElastic: (t: number) => {
    const c4 = (2 * Math.PI) / 3;
    return t === 0
      ? 0
      : t === 1
        ? 1
        : Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * c4) + 1;
  },
  easeInOutElastic: (t: number) => {
    const c5 = (2 * Math.PI) / 4.5;
    return t === 0
      ? 0
      : t === 1
        ? 1
        : t < 0.5
          ? -(Math.pow(2, 20 * t - 10) * Math.sin((20 * t - 11.125) * c5)) / 2
          : (Math.pow(2, -20 * t + 10) * Math.sin((20 * t - 11.125) * c5)) / 2 + 1;
  },
  easeInBounce: (t: number) => 1 - EASING_FUNCTIONS.easeOutBounce(1 - t),
  easeOutBounce: (t: number) => {
    const n1 = 7.5625;
    const d1 = 2.75;
    if (t < 1 / d1) {
      return n1 * t * t;
    } else if (t < 2 / d1) {
      return n1 * (t -= 1.5 / d1) * t + 0.75;
    } else if (t < 2.5 / d1) {
      return n1 * (t -= 2.25 / d1) * t + 0.9375;
    } else {
      return n1 * (t -= 2.625 / d1) * t + 0.984375;
    }
  },
  easeInOutBounce: (t: number) =>
    t < 0.5
      ? (1 - EASING_FUNCTIONS.easeOutBounce(1 - 2 * t)) / 2
      : (1 + EASING_FUNCTIONS.easeOutBounce(2 * t - 1)) / 2,
} as const;

/** The four control points of a cubic bezier easing: x1, y1, x2, y2. */
export type EasingPoints = [number, number, number, number];

export const DEFAULT_CUSTOM_EASING: EasingPoints = [0.25, 0.1, 0.25, 1.0];

export type EasingName = keyof typeof EASING_FUNCTIONS | 'custom';

export const ASPECT_RATIOS = {
  youtube_video: {
    width: 1920,
    height: 1080
  },
  tiktok_video: {
    width: 1080,
    height: 1920
  },
  instagram_potrait: {
    width: 1080,
    height: 1440
  },
  instagram_post: {
    width: 1080,
    height: 1080
  }
} as const;


export type AspectRatio = keyof typeof ASPECT_RATIOS;