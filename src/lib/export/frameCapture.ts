/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import Konva from 'konva';
import type Runtime from '@/engine/Runtime';
import { getRegisteredVideos } from '@/lib/media/videoRegistry';
import { isVisibleInMode } from '@/lib/scene/visibility';
import { isExportVisible } from '@/lib/export/exportVisibility';
import { useEditorStore } from '@/stores/editorStore';
import {
    SCENE_CONTENT_NAME,
    SCENE_HEADER_NAME,
    SCENE_BORDER_NAME,
    SCENE_BACKGROUND_NAME,
} from '@/lib/core/constants';
import { useTimelineStore } from '@/stores/timelineStore';
import {
  applyOverrides,
  captureOverrides,
  overridePlan,
  restoreOverrides,
  type Override,
} from '../scene/stageOverrides';
import {
  HEALTHY_SEEK,
  planSeek,
  recordSeekOutcome,
  shouldAwaitSeek,
  type SeekHealth,
  type SeekOutcome,
} from '../timeline/seekHealth';

/** Cap on waiting for a 'seeked' event before capturing anyway. */
const SEEK_TIMEOUT_MS = 2000;

/**
 * Message shown when the layer cannot be read back.
 *
 * Drawing an image from another origin without CORS locks the canvas, and every
 * read of it — `toDataURL`, `getImageData`, constructing a `VideoFrame` — fails
 * from then on. The failure surfaces far from its cause, so it is named here.
 */
const TAINTED_CANVAS_MESSAGE =
    'The scene canvas cannot be read back, which means some media was loaded without ' +
    'CORS access. Re-import the affected image or video and try again.';

/** What an export says when the stage has no layer to capture. */
const MISSING_LAYER = 'Export could not find the scene layer to capture.';

export class FrameCapture {
  private runtime: Runtime;
  private stage: Konva.Stage;
  /** The editor chrome this session hid, to be shown again when it ends. */
  private furniture: Konva.Node[] = [];
  private width: number;
  private height: number;
  private logicalWidth: number;
  private logicalHeight: number;
  private backgroundColor: string | null = null;
  /**
   * Reused across frames: allocating a fresh canvas per frame leaves thousands
   * of them for the collector over a long export.
   */
  private outputCanvas: HTMLCanvasElement | null = null;
  /** Tainting is a property of the scene, so it only has to be proven once. */
  private taintChecked = false;
  /**
   * How each video has been answering, so one that has stopped is not waited on.
   *
   * One record per source rather than a set of written-off elements beside a
   * map of counters. Two collections were two answers to one question and
   * could disagree; the rule that moves between them lives in `seekHealth`,
   * where the difference between "three in a row" and "three altogether" —
   * which is the difference between a slow clip and a frozen one — is tested.
   */
  private seekHealth = new WeakMap<HTMLVideoElement, SeekHealth>();
  /**
   * Sources whose frames could not be stepped, so the export shows them frozen.
   *
   * Kept because the export has to be able to say so. Giving up on a video was
   * a `console.warn` and nothing else — stripped from production builds — so a
   * clip that failed to seek produced a video frozen on one frame, reported as
   * a successful export, with no indication anywhere that anything went wrong.
   */
  private frozenSources = new Set<string>();

  private restoreStage: (() => void) | null = null;
  /** Everything the export takes over, re-asserted on every frame. */
  private overrides: Override[] = [];

  constructor(
    runtime: Runtime,
    stage: Konva.Stage,
    width: number,
    height: number,
    logicalWidth?: number,
    logicalHeight?: number
  ) {
    this.runtime = runtime;
    this.stage = stage;
    this.width = width;
    this.height = height;
    this.logicalWidth = logicalWidth || width;
    this.logicalHeight = logicalHeight || height;
  }

  public setBackgroundColor(color: string) {
    this.backgroundColor = color;
  }

  /**
   * Prepares the Konva stage and layer for the export session.
   * Runs once before the frame rendering loop begins to avoid redundant
   * tree searches and canvas reconfigurations on every frame.
   */
  public prepareStage(): void {
    if (this.restoreStage) return;

    // Announced for the whole capture rather than per frame: everything that
    // keeps the editor's own view in step is dead work until `destroy` runs.
    useTimelineStore.getState().setIsExporting(true);

    const mainLayer = this.stage.getChildren()[0] as Konva.Layer | undefined;
    // Said out loud, and said once. Returning quietly left `restoreStage` null,
    // which is the flag `renderFrame` reads to decide whether preparation has
    // happened — so every frame ran the whole preparation again and none of it
    // took. The same condition is fatal one method down; it is fatal here.
    if (!mainLayer) throw new Error(MISSING_LAYER);

    // One list, read by the capture, by the per-frame re-assert and by the
    // restore. It was three hand-written lists that nothing linked, and they
    // had already parted company: the backdrop was painted once and never
    // re-asserted, so changing the project background mid-export replaced the
    // colour the export dialog had been given, from that frame on.
    this.overrides = overridePlan({
      stage: this.stage,
      layer: mainLayer,
      sceneContent: mainLayer.findOne<Konva.Group>(`.${SCENE_CONTENT_NAME}`) ?? null,
      backdrop: mainLayer.findOne<Konva.Rect>(`.${SCENE_BACKGROUND_NAME}`) ?? null,
      logicalWidth: this.logicalWidth,
      logicalHeight: this.logicalHeight,
      backgroundColor: this.backgroundColor,
    });
    const captured = captureOverrides(this.overrides);
    applyOverrides(this.overrides);

    // Node identity rather than an attribute value, so this stays here: only
    // the nodes this pass actually hid are shown again.
    const hidden = [
      ...mainLayer.find('.editor-grid-line'),
      ...mainLayer.find('.editor-audio-icon'),
      // Editor furniture: the scene's name belongs above the canvas, not in
      // it, and its edge would otherwise print a half-pixel line around every
      // exported frame — the stroke straddles the boundary being captured.
      ...mainLayer.find(`.${SCENE_HEADER_NAME}`),
      ...mainLayer.find(`.${SCENE_BORDER_NAME}`),
    ].filter(node => node.visible());
    this.furniture = hidden;
    hidden.forEach(node => node.hide());

    // Object visibility is decided per frame, in `applyExportVisibility`.

    this.restoreStage = () => {
      restoreOverrides(captured);
      this.overrides = [];

      hidden.forEach(node => node.show());
      this.furniture = [];
      this.restoreEditorVisibility(mainLayer);

      this.stage.batchDraw();
    };
  }

  /**
   * Seek the runtime to `time`, force a Konva redraw, then capture.
   * Returns a Canvas element for VideoFrame creation.
   */
  async renderFrame(time: number): Promise<HTMLCanvasElement> {
    if (!this.restoreStage) {
      this.prepareStage();
    }

    this.runtime.seekAll(time);

    await this.waitForVideoSeek(time);

    // Say what is drawn, for this frame. `seekAll` above reaches the sync
    // manager, which applies the *editor's* visibility rule to anything it
    // touched — the eye included, and the eye is an authoring convenience a
    // render has no business honouring.
    this.applyExportVisibility();
    this.applyCaptureGeometry();

    const mainLayer = this.stage.getChildren()[0] as Konva.Layer | undefined;
    if (!mainLayer) {
      throw new Error(MISSING_LAYER);
    }

    return this.captureLayer(mainLayer);
  }

  /**
   * Puts the capture geometry back, for this frame.
   *
   * Set once and then assumed to hold, which it does not. The editor window is
   * fully live while an export runs — the loop yields on its own progress emit
   * — and the stage transform is React state: a wheel-scroll, a window resize
   * or anything else that reaches `commitPan`, `commitZoom` or the layout
   * effect rewrites it mid-render. Konva bakes the stage transform into the
   * captured pixels, so whatever the user did landed in the finished file, and
   * the export reported success.
   *
   * Re-asserting costs a comparison per attribute: Konva ignores a write that
   * changes nothing, so on the overwhelmingly common frame where nobody has
   * touched anything this does nothing at all.
   */
  private applyCaptureGeometry(): void {
    applyOverrides(this.overrides);
  }

  /**
   * Sets what is drawn in this frame, and re-hides the chrome.
   *
   * Asked again every frame rather than cached, because every part of the
   * answer moves: `display` is animated, and the sync manager rewrites node
   * visibility from the *editor's* rule on every `object:updated` — one of
   * which the seek above emits for every object whose evaluated props changed.
   *
   * The chrome goes back too. Three of the four kinds are React's own and
   * nothing else writes them, but the audio icon is the audio object's
   * registered node, so the sync manager showed it again the moment anything
   * about that track changed — and a music bed with a fade on it changes every
   * frame. Konva ignores a write that changes nothing, so re-asserting them
   * costs one comparison each.
   */
  private applyExportVisibility(): void {
    const mainLayer = this.stage.getChildren()[0] as Konva.Layer | undefined;
    if (!mainLayer) return;

    for (const obj of this.runtime.getAllObjects()) {
      const node = mainLayer.findOne(`#${obj.id}`);
      if (node) node.visible(isExportVisible(obj));
    }

    for (const node of this.furniture) node.hide();
  }

  /**
   * Hands object visibility back to the editor's own rule.
   *
   * The export wrote the render's answer onto every node; this writes the
   * editor's, which is what the sync manager would have written and what the
   * eye means. Done here rather than left to the next `object:updated`, because
   * an export that ends on a still scene emits none.
   */
  private restoreEditorVisibility(mainLayer: Konva.Layer): void {
    const mode = useEditorStore.getState().editorMode;

    for (const obj of this.runtime.getAllObjects()) {
      const node = mainLayer.findOne(`#${obj.id}`);
      if (node) node.visible(isVisibleInMode(obj.props, mode));
    }
  }

  /**
   * Draws the prepared layer into the output canvas at the export resolution.
   *
   * The layer is copied canvas-to-canvas rather than through a PNG data URL.
   * Encoding every frame to PNG and decoding it back cost an asynchronous image
   * load and a multi-megabyte string per frame, and it hid read-back failures:
   * Konva swallows the error and returns `''`, which then surfaced much later
   * as an unexplained decode failure.
   */
  private captureLayer(mainLayer: Konva.Layer): HTMLCanvasElement {
    const pixelRatio = this.width / this.logicalWidth;

    const layerCanvas = mainLayer.toCanvas({
      x: 0,
      y: 0,
      width: this.logicalWidth,
      height: this.logicalHeight,
      pixelRatio,
    });

    if (!this.outputCanvas) {
      this.outputCanvas = document.createElement('canvas');
    }
    const canvas = this.outputCanvas;
    canvas.width = this.width;
    canvas.height = this.height;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Export could not obtain a 2D drawing context for the output frame.');
    }

    ctx.clearRect(0, 0, this.width, this.height);
    if (this.backgroundColor) {
      ctx.fillStyle = this.backgroundColor;
      ctx.fillRect(0, 0, this.width, this.height);
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(layerCanvas, 0, 0, this.width, this.height);

    this.assertReadable(ctx);
    return canvas;
  }

  /**
   * Proves the frame can be read back before it reaches the encoder.
   *
   * `VideoFrame` construction is what would otherwise fail, several layers away
   * from the image that caused it, so the check happens here — once, since a
   * scene that taints one frame taints all of them.
   */
  private assertReadable(ctx: CanvasRenderingContext2D): void {
    if (this.taintChecked) return;
    try {
      ctx.getImageData(0, 0, 1, 1);
      this.taintChecked = true;
    } catch {
      throw new Error(TAINTED_CANVAS_MESSAGE);
    }
  }

  /**
   * Steps every video object to the source frame this timeline position maps to
   * and waits for the decode to land, so the capture below draws that frame.
   *
   * Video elements back Konva images without ever entering the document, so
   * they can only be reached through the registry — a DOM query finds nothing.
   */
  private async waitForVideoSeek(time: number): Promise<void> {
    const videos = getRegisteredVideos();
    if (videos.length === 0) return;

    await Promise.all(videos.map(({ objectId, element, getSourceTime }) => {
      // A clip that contributes no pixels to this frame is not worth waiting
      // for. Most clips already cost nothing outside their own window, because
      // their source time stops advancing and the seek short-circuits — but one
      // that is *inside* its window and hidden, by a Visibility animation or by
      // a hidden group, keeps advancing and so was seeked and awaited on every
      // frame of the export for a picture nobody would see.
      const obj = this.runtime.getObject(objectId);
      if (obj && !isExportVisible(obj)) return Promise.resolve();

      // A clip that failed to load never fires 'seeked'. Skipping known broken
      // elements avoids repeated timeout penalties.
      if (element.error) {
        this.writeOff(element);
        return Promise.resolve();
      }
      if (!shouldAwaitSeek(this.healthOf(element))) return Promise.resolve();

      // Playback must not advance the clip under us between seek and capture.
      if (!element.paused) element.pause();

      const { targetTime, needsSeek } = planSeek(
        getSourceTime(time),
        element.duration,
        element.currentTime,
        element.readyState,
      );
      if (!needsSeek) return Promise.resolve();

      return new Promise<void>((resolve) => {
        let settled = false;
        const finish = (outcome: 'seeked' | 'timeout' | 'error') => {
          if (settled) return;
          settled = true;
          this.noteSeekOutcome(element, outcome);
          element.removeEventListener('seeked', onSeeked);
          element.removeEventListener('error', onError);
          clearTimeout(timeout);
          resolve();
        };
        const onSeeked = () => finish('seeked');
        const onError = () => finish('error');

        const timeout = setTimeout(() => finish('timeout'), SEEK_TIMEOUT_MS);
        element.addEventListener('seeked', onSeeked);
        element.addEventListener('error', onError);
        try {
          element.currentTime = targetTime;
        } catch {
          finish('error');
        }
      });
    }));
  }

  private healthOf(element: HTMLVideoElement): SeekHealth {
    return this.seekHealth.get(element) ?? HEALTHY_SEEK;
  }

  /**
   * Records how one seek ended, and writes the video off once it has stopped
   * responding. The rule itself is in `seekHealth`, where it can be tested;
   * this keeps the record and says something the first time a source is lost.
   */
  private noteSeekOutcome(
    element: HTMLVideoElement,
    outcome: SeekOutcome,
  ): void {
    const before = this.healthOf(element);
    const after = recordSeekOutcome(before, outcome);
    this.seekHealth.set(element, after);

    if (after.writtenOff && !before.writtenOff) {
      if (outcome === 'timeout') {
        console.warn(
          `[export] a video stopped responding to seeks after ${after.consecutiveTimeouts} ` +
          'attempts; the remaining frames will use whatever it last decoded.',
        );
      }
      this.writeOff(element);
    }
  }

  /** Gives up on a video, remembering which one so the export can report it. */
  private writeOff(element: HTMLVideoElement): void {
    this.frozenSources.add(element.currentSrc || element.src);
  }

  /**
   * Sources this export could not step, and so has drawn frozen.
   *
   * Read once the render is done: reporting mid-export would interrupt a render
   * that is going to finish anyway, over something the user cannot act on until
   * it has.
   */
  public frozenVideoSources(): string[] {
    return [...this.frozenSources];
  }

  destroy(): void {
    useTimelineStore.getState().setIsExporting(false);

    if (this.restoreStage) {
      this.restoreStage();
      this.restoreStage = null;
    }
    // Release the reused frame buffer; at 4K it holds ~33MB.
    if (this.outputCanvas) {
      this.outputCanvas.width = 0;
      this.outputCanvas.height = 0;
      this.outputCanvas = null;
    }
  }
}
