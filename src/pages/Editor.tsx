/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useEffect, useRef, useState } from 'react';
import { listen, type EventCallback, type UnlistenFn } from '@tauri-apps/api/event';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { Toolbar } from '@/components/editor/shell/Toolbar';
import { Dock } from '@/components/dock/Dock';
import { SceneContextMenu } from '@/components/editor/shell/SceneContextMenu';
import { ErrorBoundary } from '@/components/ErrorBoundary';
// Side-effect import: registers the editor's dockable panels before the Dock
// reads the registry. Adding a panel means editing that file and nothing else.
import '@/components/editor/panels/editorPanels';
import { useRuntimeStore } from '@/stores/runtimeStore';
import { useSettings } from '@/hooks/useSettings';
import { useWindowReveal } from '@/hooks/useWindowReveal';
import { useAutoSave } from '@/hooks/useAutoSave';
import { useKeyboardShortcuts } from '@/hooks/useKeyboardShortcuts';
import { useWindowTitle } from '@/hooks/useWindowTitle';
import { useNativeMenu } from '@/hooks/useNativeMenu';
import { CustomMenuBar } from '@/components/editor/shell/CustomMenuBar';
import { FrameCapture } from '@/lib/export/frameCapture';
import {
  ExportCancelled,
  mediaWarningMessage,
  MUX_PROGRESS_FLOOR,
  muxProgressPercent,
  resolveEncoderConfig,
  resolveExportPipeline,
  resolveExportRange,
  isKeyFrame,
  RENDER_PROGRESS_CEILING,
} from '@/lib/export/exportEncoding';
import { waitForEncoderDrain } from '@/lib/export/encoderBackpressure';
import { createExportMuxer } from '@/lib/export/exportMuxer';
import type { ExportSettings } from '@/engine/Types';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { AlertCircle } from 'lucide-react';
import { useProjectStore } from '@/stores/projectStore';
import { exportSeedIsStale, type ExportSeed } from '@/lib/export/exportSeed';
import { getActiveScene, useActiveScene } from '@/stores/runtimeStore';
import { aspectDimensions, sceneDimensions, sceneDuration } from '@/lib/scene/sceneDimensions';
import { UNSAVED_WORK_CHOICES, unsavedWorkMessage } from '@/lib/project/unsavedWork';
import { useTimelineStore } from '@/stores/timelineStore';
import { DEFAULT_BACKGROUND_COLOR, MS_PER_SECOND, US_PER_MILLISECOND, WINDOW_EVENTS, WINDOW_LABELS, WINDOW_SIZES } from '@/lib/core/constants';
import { ProjectSettings } from '@/types/project';
import { AudioMixer, AudioTrackInfo, VolumeSample } from '@/lib/audio/AudioMixer';
import { getFreezeIntervals } from '@/lib/timeline/videoFreeze';
import { getMediaDelay, getMediaStopAt, getMediaStartOffset, getEffectiveVolume } from '@/lib/timeline/mediaTiming';
import {
  discardTempFile,
  ensureWorkDirectory,
  intermediateFileName,
  muxWithFFmpeg,
  cancelMux,
  sweepStaleIntermediates,
  writeExportFile,
} from '@/lib/export/ffmpegMuxer';
import { askDialogWindow, showDialogWindow, takePendingProject } from '@/lib/platform/tauri';

import { useFileSystem } from '@/hooks/useFileSystem';
const appWindow = getCurrentWebviewWindow()

/** Rate at which animated volume is sampled into a gain envelope for export. */
const VOLUME_SAMPLE_HZ = 20;

/**
 * Replays an object's volume animations across the export range so the mixed
 * audio follows the same fades the preview plays.
 *
 * Returns undefined when the object has no volume animation, letting the mixer
 * use a single static gain instead.
 *
 * Asks the runtime what the volume *would* be rather than seeking the document
 * there. It used to seek: twenty times per second of export, so twelve thousand
 * full evaluations of every scene in the project before the first frame — each
 * one dragging the editor's own Konva sync and React refresh along behind it,
 * to answer a question about one property of one object. The window was frozen
 * throughout, including for the Cancel button, while the export dialog showed a
 * spinner that looked alive.
 *
 * Through the evaluator rather than by folding the animations here, so the
 * exported fade and the previewed one cannot drift into different shapes.
 */
function sampleVolumeAutomation(
  runtime: NonNullable<ReturnType<typeof useRuntimeStore.getState>['runtime']>,
  objectId: string,
  startSec: number,
  durationSec: number,
): VolumeSample[] | undefined {
  const hasVolumeAnimation = runtime.getAllAnimations().some(anim =>
    anim.objId === objectId &&
    (anim.to?.volume !== undefined || anim.from?.volume !== undefined)
  );
  if (!hasVolumeAnimation) return undefined;

  const samples: VolumeSample[] = [];
  const step = 1 / VOLUME_SAMPLE_HZ;
  for (let time = 0; time < durationSec + step; time += step) {
    const clamped = Math.min(time, durationSec);
    const props = runtime.propsAt((startSec + clamped) * 1000, objectId);
    samples.push({ time: clamped, value: getEffectiveVolume(props ?? {}) });
    if (clamped >= durationSec) break;
  }
  return samples;
}

export function Editor() {
  const { setPendingProjectPath } = useRuntimeStore();
  const { appSettings, themeReady } = useSettings();
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  useWindowReveal(themeReady && !isLoading);
  // The editor window owns autosave, and is the only caller of this.
  useAutoSave();
  const { projectSettings, setProjectSettings } = useProjectStore();
  const activeScene = useActiveScene();
  // What the export window was last told the canvas is, so a change to it can be
  // recognised as one. Null until the window has asked for anything.
  const seededExportRef = useRef<ExportSeed | null>(null);

  useKeyboardShortcuts({
    onOpenExport: () => handleOpenExport(),
    onOpenSettings: () => handleOpenSettings(),
  });
  useWindowTitle();
  useNativeMenu({
    onOpenExport: () => handleOpenExport(),
    onOpenSettings: () => handleOpenSettings(),
  });

  /**
   * Holding the window open over unsaved work.
   *
   * Tauri hands the close request to the frontend rather than acting on it, so
   * the window stays up until something calls `close()` again — which is what
   * `preventDefault` here relies on. `closingConfirmed` is the way back out:
   * the second request has to pass straight through, or answering the dialog
   * would only raise it again.
   */
  const closingConfirmed = useRef(false);
  const promptOpen = useRef(false);
  const { saveProjectAs, saveProjectToPath } = useFileSystem();

  /**
   * The prompt as it stands now, for a listener registered once at mount.
   *
   * `useFileSystem` hands back fresh closures each render, each holding the
   * runtime as it was — and at mount there is no runtime yet, so a listener
   * that kept that first copy would answer Save by saving nothing.
   */
  const askBeforeClosingRef = useRef<() => Promise<void>>(async () => { });

  // The loading and error screens replace the editor entirely, dialog and all,
  // so a prompt raised from one would hold the window open with nothing on
  // screen to answer it. Mirrored into a ref because the listener below is
  // registered once and would otherwise read whatever these were at mount.
  const editorIsUp = useRef(false);
  useEffect(() => {
    editorIsUp.current = !isLoading && error === null;
  }, [isLoading, error]);

  useEffect(() => {
    // The unlisten is awaited in the cleanup rather than captured on the way in.
    // Registration is asynchronous and this effect is mounted twice under
    // StrictMode, so a cleanup that runs while `onCloseRequested` is still
    // pending tears down nothing and leaves a second live handler behind — the
    // same trap the listener effect below spells out at length, and the reason
    // this shape is written the same way in three places now.
    const registered = appWindow.onCloseRequested((event) => {
      if (closingConfirmed.current || !editorIsUp.current) return;
      if (!useProjectStore.getState().isDirty) return;
      event.preventDefault();
      void askBeforeClosingRef.current();
    }).catch(err => {
      console.error('[Editor] Failed to watch for window close:', err);
      return undefined;
    });

    return () => { void registered.then(unlisten => unlisten?.()); };
  }, []);

  const closeForReal = async (): Promise<void> => {
    closingConfirmed.current = true;
    try {
      try {
        await appWindow.destroy();
      } catch {
        await appWindow.close();
      }
    } catch (error) {
      console.error('Error closing editor:', error);
      // The window is still here, so the guard has to be armed again — else
      // the next close would go through with the changes still unsaved.
      closingConfirmed.current = false;
    }
  };

  /**
   * Saves, and reports whether the work actually reached the disk.
   *
   * A cancelled file picker and a failed write both count as "no": the user
   * asked to keep their changes, and nothing has been written anywhere.
   */
  const saveBeforeClosing = async (): Promise<boolean> => {
    try {
      const path = useProjectStore.getState().currentProjectPath;
      return path
        ? await saveProjectToPath(path)
        : !(await saveProjectAs()).error;
    } catch (error) {
      console.error('Error saving before close:', error);
      return false;
    }
  };

  /**
   * The question standing between unsaved work and a closed window.
   *
   * Three answers rather than two, because "are you sure?" is the wrong
   * question: the user did mean to close, and what they need is a way to keep
   * their work while doing it. Dismissing the dialog is read as Cancel — the
   * only reading that cannot lose anything.
   */
  const askBeforeClosing = async (): Promise<void> => {
    // The title bar's X can be hit again while the dialog is up, and each
    // press raises another close request.
    if (promptOpen.current) return;
    promptOpen.current = true;
    try {
      const answer = await askDialogWindow(
        unsavedWorkMessage(useProjectStore.getState().currentProjectPath, 'closing'),
        UNSAVED_WORK_CHOICES,
      );
      if (answer === 'save' && !(await saveBeforeClosing())) return;
      if (answer !== 'save' && answer !== 'discard') return;
      await closeForReal();
    } finally {
      promptOpen.current = false;
    }
  };

  askBeforeClosingRef.current = askBeforeClosing;

  useEffect(() => {
    const projectPath = new URLSearchParams(window.location.search).get('projectPath');
    if (projectPath) {
      setPendingProjectPath(projectPath);
    }

    // When the application was launched by opening a document, the host holds
    // the path until a window asks for it. Pulling it here rather than
    // receiving it as an event avoids racing our own listener registration.
    //
    // Not gated on `cancelled`, unlike the timer below, and that difference is
    // the point: the host hands the path over *once* and forgets it, so a
    // result that arrives after this effect is torn down is the only copy there
    // will ever be. Discarding it lost the project outright — and it is
    // reliably lost under StrictMode, which mounts this twice: the first take
    // drains the host and is thrown away by the cleanup, and the second finds
    // nothing left. The user is left with the launcher closed, a title bar
    // naming their project, an empty canvas, and no error.
    if (!projectPath) {
      takePendingProject()
        .then((opened) => {
          if (opened) setPendingProjectPath(opened);
        })
        .catch((err) => console.error('Failed to claim opened project:', err))
        .finally(() => {
          setIsLoading(false);
        });
    } else {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    /**
     * Registration is asynchronous, and this effect is mounted twice under
     * StrictMode. Assigning each unlisten to its own variable meant the first
     * cleanup ran while `listen` was still pending and tore down nothing, so
     * the second mount left two live handlers on every event — two concurrent
     * exports writing one output file among them. Anything that resolves after
     * disposal is unlistened immediately instead.
     */
    let disposed = false;
    const unlisteners: UnlistenFn[] = [];
    const track = async <T,>(event: string, handler: EventCallback<T>): Promise<void> => {
      const unlisten = await listen<T>(event, handler);
      if (disposed) unlisten();
      else unlisteners.push(unlisten);
    };

    const setupListeners = async () => {
      try {
        await track<string>(WINDOW_EVENTS.loadProject, async (event) => {
          try {
            const projectPath = event.payload;
            setPendingProjectPath(projectPath);
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to set pending project');
          }
        });

        await track<ExportSettings>(WINDOW_EVENTS.startExport, async (event) => {
          console.log('Export request:', event.payload);
          // Two exports writing the same path interleave their output and the
          // file that results decodes as garbage, so a second request while one
          // is in flight is refused rather than queued.
          if (exportRunningRef.current) {
            console.warn('Export already in progress; ignoring duplicate request.');
            return;
          }
          exportRunningRef.current = true;
          try {
            exportCancelledRef.current = false;
            exportAbortRef.current = new AbortController();
            await handleExport(event.payload);
          } catch (err) {
            if (err instanceof ExportCancelled) return;
            setError(err instanceof Error ? err.message : 'Export failed');
          } finally {
            exportRunningRef.current = false;
            // Lowered here because this is the one exit every path reaches.
            // `FrameCapture.destroy` lowers it too, but the capture is not
            // built until the render loop starts — and the flag is now raised
            // before the audio mix, so a failure in that phase would otherwise
            // leave the editor permanently declining to refresh its own view.
            useTimelineStore.getState().setIsExporting(false);
          }
        });

        // Set from the export window's Cancel button, and also when that window
        // is closed mid-render — otherwise the export carried on with nowhere
        // left to report to.
        await track(WINDOW_EVENTS.cancelExport, () => {
          exportCancelledRef.current = true;
          // Reaches the audio mix, which awaits network rather than polling a
          // flag between frames the way the render loop does.
          exportAbortRef.current?.abort();
          // The flag alone cannot reach a running FFmpeg, and that is where the
          // slowest exports spend their time.
          void cancelMux();
        });

        // Both auxiliary windows ask for their contents once they are able to
        // receive them. Registered here, at editor mount, so the listeners are
        // always in place long before either window can exist.
        await track(WINDOW_EVENTS.requestExportSettings, async () => {
          try {
            await sendExportSettings();
          } catch (err) {
            console.error('[Editor] Failed to answer export settings request:', err);
          }
        });

        await track(WINDOW_EVENTS.requestProjectSettings, async () => {
          try {
            const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
            const win = await WebviewWindow.getByLabel(WINDOW_LABELS.projectSettings);
            await win?.emit(WINDOW_EVENTS.loadProjectSettings, settingsForActiveScene());
          } catch (err) {
            console.error('[Editor] Failed to answer settings request:', err);
          }
        });

        await track<ProjectSettings>(WINDOW_EVENTS.saveProjectSettings, async (event) => {
          try {
            const projectSettings = event.payload;

            // The window was seeded with the *scene's* duration and aspect
            // ratio — `settingsForActiveScene` overlays them onto the project
            // values before sending — so writing them straight back would save
            // as the project default a number the user was never shown as one.
            // Adjust one scene and every later scene silently starts at its
            // length, and any scene with no duration of its own is retimed.
            const stored = useProjectStore.getState().projectSettings;
            setProjectSettings({
              ...projectSettings,
              defaultDuration: stored.defaultDuration,
              aspectRatio: stored.aspectRatio,
            });

            const currentRuntime = useRuntimeStore.getState().runtime;
            if (currentRuntime) {
              // Duration and canvas size belong to a scene now, but the settings
              // window is still where they are edited, so what it sends is
              // applied to the scene in front of the user — and kept in the
              // project settings as the default new scenes start from.
              //
              // Through the store rather than the runtime: the trim a shortening
              // needs used to be spelled out here, which made this the only
              // retiming path that did it — and, going straight to the runtime,
              // the only edit in the editor that no undo could reverse.
              useRuntimeStore.getState().updateScene(
                currentRuntime.getActiveSceneId(),
                {
                  duration: projectSettings.defaultDuration,
                  aspectRatio: projectSettings.aspectRatio,
                },
                { coalesce: false },
              );
            }
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Fetch project settings failed');
          }
        });
      } catch (err) {
        console.error('Error setting up listeners:', err);
      }
    };

    setupListeners();

    return () => {
      disposed = true;
      unlisteners.forEach(unlisten => unlisten());
    };
  }, []);

  /**
   * Raised when the user asks a running export to stop.
   *
   * The render loop is a plain `await` loop inside `handleExport`, so the only
   * way to interrupt it is for the loop to look at something the event handler
   * can write. A ref, because the loop is not re-created when React re-renders.
   */
  const exportCancelledRef = useRef(false);
  /**
   * The same cancellation, in the form a fetch can hear.
   *
   * The flag is polled between frames, which is enough once the render loop is
   * running — but nothing polls anything during the audio mix, and that is
   * where an export can wait longest. Cancel was inert for the whole of it.
   */
  const exportAbortRef = useRef<AbortController | null>(null);

  /**
   * True while an export is rendering.
   *
   * A ref rather than state for the same reason as the cancel flag: the guard
   * is read inside an event handler registered once, which would otherwise
   * close over the value as it stood at registration.
   */
  const exportRunningRef = useRef(false);

  const handleExport = async (exportSettings: ExportSettings) => {
    const currentRuntime = useRuntimeStore.getState().runtime;
    const currentStage = useRuntimeStore.getState().stage;

    if (!currentRuntime || !currentStage) {
      throw new Error('Runtime or Stage not initialized');
    }

    // WebCodecs backs the whole pipeline. Without it every later step fails with
    // a bare ReferenceError, which tells the user nothing about what to do.
    if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
      throw new Error('Video export is unavailable: this build has no WebCodecs support.');
    }

    console.log('[Export] Runtime found, animations:', currentRuntime.getAllAnimations().length);

    // Live playback would advance media and animations between the per-frame
    // seek and the capture, so stop it for the duration of the export.
    const wasPlaying = useTimelineStore.getState().playing;
    if (wasPlaying) {
      useTimelineStore.getState().pause();
      currentRuntime.pauseAll();
    }

    // Design mode has the runtime evaluating baselines instead of animations.
    // The export renders the finished video whatever the viewport is showing,
    // so animations go back on for the duration — without this every exported
    // frame would be identical.
    const animationsWereSuppressed = currentRuntime.isAnimationsSuppressed();
    if (animationsWereSuppressed) {
      currentRuntime.setAnimationsSuppressed(false);
    }

    try {
      const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
      const exportWindow = await WebviewWindow.getByLabel(WINDOW_LABELS.export);

      // Resolved up front: an inverted or zero-length range would otherwise
      // finalise a container with no frames, producing a file that saves
      // without error and then refuses to open.
      const { startTimeSec, endTimeSec, totalFrames } = resolveExportRange(
        exportSettings.startFrame,
        exportSettings.endFrame,
        exportSettings.fps,
        sceneDuration(getActiveScene(), projectSettings)
      );
      // The encoded video is a whole number of frames, which is up to one frame
      // longer than the requested range. Mixing to that length keeps both streams
      // the same duration so the mux does not have to trim either.
      const exportDurationSec = totalFrames / exportSettings.fps;
      const frameIntervalMs = MS_PER_SECOND / exportSettings.fps;

      const objects = currentRuntime.getAllObjects();
      const audioOrVideoObjects = objects.filter(
        obj => obj.type === 'audio' || (obj.type === 'video' && obj.props.src)
      );

      let audioWavBlob: Blob | null = null;
      let undecodableAudio: string[] = [];
      let frozenVideo: string[] = [];

      if (exportSettings.includeAudio !== false && audioOrVideoObjects.length > 0) {
        // Raised here rather than by `prepareStage`, which does not run until
        // the render loop starts. Sampling a track's volume automation seeks the
        // whole document twenty times per second of export — twelve thousand
        // full evaluations for a ten-minute render, every one of them before
        // frame 0 and every one of them paying for the editor's own view to be
        // brought back into step with a frame nobody is looking at.
        useTimelineStore.getState().setIsExporting(true);

        if (exportWindow) {
          await exportWindow.emit(WINDOW_EVENTS.exportProgress, {
            status: 'rendering',
            currentFrame: 0,
            totalFrames: totalFrames,
            progress: 0,
            message: 'Extracting and mixing audio tracks...'
          });
        }

        const tracks: AudioTrackInfo[] = audioOrVideoObjects
          // A muted clip contributes nothing — don't decode or mix it.
          .filter(obj => !obj.props.muted)
          .map(obj => {
            const stopAt = getMediaStopAt(obj.props);
            // Freeze spans are authored on the timeline; the mixer works in
            // export-range time, so they are rebased here.
            const freezes = getFreezeIntervals(currentRuntime.getObjectAnimations(obj.id), endTimeSec)
              .map(span => ({ start: span.start - startTimeSec, end: span.end - startTimeSec }));
            return {
              src: obj.props.src || '',
              freezes,
              delay: getMediaDelay(obj.props),
              stopAt: stopAt === null ? Infinity : stopAt,
              startOffset: getMediaStartOffset(obj.props),
              loop: obj.props.loop || false,
              volume: getEffectiveVolume(obj.props),
              volumeAutomation: sampleVolumeAutomation(
                currentRuntime,
                obj.id,
                startTimeSec,
                exportDurationSec,
              ),
            };
          });

        const mixed = await AudioMixer.mix(
          tracks, startTimeSec, exportDurationSec, undefined, exportAbortRef.current?.signal,
        );
        if (mixed.buffer) {
          audioWavBlob = await AudioMixer.encodeWavAsync(mixed.buffer);
        }
        // Held until the export finishes rather than reported here: interrupting
        // a render that is otherwise going to succeed, to say something the user
        // can do nothing about until it ends, is worse than telling them once it
        // has. Dropped tracks used to reach a `console.warn` and nothing else.
        undecodableAudio = mixed.undecodable;
      }

      await sweepStaleIntermediates();

      const pipeline = resolveExportPipeline(exportSettings.format, audioWavBlob !== null);

      // The codec needs even dimensions and a level that admits this frame size,
      // so the encoder's opinion of the resolution is the one everything
      // downstream — capture, muxer, VideoFrame — has to agree with.
      const encoderConfig = await resolveEncoderConfig(
        {
          width: exportSettings.width,
          height: exportSettings.height,
          fps: exportSettings.fps,
          quality: exportSettings.quality,
          codecFamily: pipeline.codecFamily,
        },
        VideoEncoder.isConfigSupported.bind(VideoEncoder)
      );
      const outputWidth = encoderConfig.width;
      const outputHeight = encoderConfig.height;

      // The scene's own canvas is what the frames are composed against; an
      // explicit request from the export window still wins.
      const logicalDimensions = exportSettings.aspectRatio
        ? aspectDimensions(exportSettings.aspectRatio)
        : sceneDimensions(getActiveScene());
      const frameCapture = new FrameCapture(
        currentRuntime,
        currentStage,
        outputWidth,
        outputHeight,
        logicalDimensions.width,
        logicalDimensions.height
      );

      if (exportSettings.backgroundColor) {
        frameCapture.setBackgroundColor(exportSettings.backgroundColor);
      }

      // WebM is encoded as VP9 in a Matroska container rather than transcoded
      // from H.264 afterwards, so FFmpeg never has to re-encode a frame.
      const muxer = await createExportMuxer(pipeline, {
        width: outputWidth,
        height: outputHeight,
        frameRate: exportSettings.fps,
      });

      // The encoder reports failures asynchronously through this callback, not
      // by throwing from encode(). Logging alone let a failed export run to
      // completion and write a truncated file, so the first error is kept and
      // raised at the next checkpoint.
      let encoderError: Error | null = null;
      const videoEncoder = new VideoEncoder({
        output: (chunk, metadata) => muxer.addVideoChunk(chunk, metadata),
        error: (e) => {
          console.error('[Export] VideoEncoder error:', e);
          encoderError = encoderError || (e instanceof Error ? e : new Error(String(e)));
        }
      });
      const throwIfEncoderFailed = () => {
        if (encoderError) throw encoderError;
      };

      videoEncoder.configure(encoderConfig);

      try {
        for (let i = 0; i < totalFrames; i++) {
          throwIfEncoderFailed();
          // Checked before the frame is rendered rather than after, so a
          // cancellation costs at most the frame already in flight.
          if (exportCancelledRef.current) throw new ExportCancelled();

          const timeMs = (startTimeSec * MS_PER_SECOND) + i * frameIntervalMs;

          const canvas = await frameCapture.renderFrame(timeMs);

          // VideoFrame timestamps are in microseconds.
          const frame = new VideoFrame(canvas, {
            timestamp: i * (frameIntervalMs * US_PER_MILLISECOND),
            duration: frameIntervalMs * US_PER_MILLISECOND
          });

          try {
            await waitForEncoderDrain({
              encoder: videoEncoder,
              isCancelled: () => exportCancelledRef.current,
              getError: () => encoderError,
              createCancelError: () => new ExportCancelled(),
            });

            videoEncoder.encode(frame, { keyFrame: isKeyFrame(i, exportSettings.fps) });
          } finally {
            frame.close();
          }

          // Emit progress (throttled to avoid flooding Tauri IPC event bus)
          if (exportWindow && (i % 2 === 0 || i === totalFrames - 1)) {
            await exportWindow.emit(WINDOW_EVENTS.exportProgress, {
              status: 'rendering',
              currentFrame: i + 1,
              totalFrames: totalFrames,
              progress: ((i + 1) / totalFrames) * RENDER_PROGRESS_CEILING,
            });
          }

          // Yielded on every frame, not every fifteenth, and not as a side
          // effect of the progress emit above.
          //
          // Cancellation is a flag this loop reads at the top of each pass, and
          // a flag set from an event listener is only ever seen if the loop
          // reaches the task queue — which it did, but by accident: the awaited
          // emit yields, and it is throttled to every other frame. So the
          // reachable latency was two frames rather than one, and any future
          // change to that throttle would have lengthened it silently, with
          // nothing naming the dependency. A cancellation that works because of
          // a progress bar is a cancellation waiting to stop working.
          await new Promise(resolve => setTimeout(resolve, 0));
        }

        await videoEncoder.flush();
        throwIfEncoderFailed();
      } finally {
        // An encoder left open holds onto hardware resources for the lifetime
        // of the window, so a failed export must not leak one.
        if (videoEncoder.state !== 'closed') videoEncoder.close();
        // Read before the destroy that discards it.
        frozenVideo = frameCapture.frozenVideoSources();
        frameCapture.destroy();
      }

      // Checked again here, and before each step below. The frame loop was
      // the only place that asked: cancelling during the mux or the transcode
      // let both run to completion and write the file anyway, while the export
      // window sat at "Cancelling…" with nothing left that could dismiss it.
      if (exportCancelledRef.current) throw new ExportCancelled();

      await muxer.finalize();

      const buffer = new Uint8Array(muxer.target.buffer);

      const { join } = await import('@tauri-apps/api/path');

      // Where the file ends up, which is not always where it was asked to go:
      // the host repairs a destination Windows cannot address, so `aux.mp4` is
      // written as `aux_.mp4`. Both writers hand back what they used, and the
      // completion event carries that — telling the user the requested path
      // would leave them looking for a file that is not there.
      let writtenPath = exportSettings.outputPath;

      if (pipeline.needsFfmpeg) {
        // Hand FFmpeg an intermediate in the container it was encoded as; it
        // only ever stream-copies from here, whatever the target format is.
        const workDir = await ensureWorkDirectory();
        const tempVideoPath = await join(workDir, intermediateFileName(pipeline.container));
        // Chunked: this is the same crossing the finished file makes, and
        // the intermediate is the larger of the two.
        await writeExportFile(tempVideoPath, buffer);

        try {
          // The last moment a cancel can be honoured on this path: once the
          // sidecar is spawned there is no way to stop it, so a cancel that
          // arrived during the write would otherwise still produce the file.
          if (exportCancelledRef.current) throw new ExportCancelled();

          if (exportWindow) {
            await exportWindow.emit(WINDOW_EVENTS.exportProgress, {
              status: 'rendering',
              currentFrame: totalFrames,
              totalFrames: totalFrames,
              progress: MUX_PROGRESS_FLOOR,
              message: audioWavBlob ? 'Muxing audio with FFmpeg...' : 'Finalizing export with FFmpeg...'
            });
          }

          writtenPath = await muxWithFFmpeg(
            tempVideoPath,
            audioWavBlob,
            exportSettings.outputPath,
            exportSettings.format,
            exportWindow
              ? secondsWritten => {
                // Not awaited, so a slow tick cannot hold up the mux — and
                // caught, because the window can be closed underneath it and
                // a rejected emit would surface as an unhandled rejection
                // rather than as the export error it is not.
                exportWindow.emit(WINDOW_EVENTS.exportProgress, {
                  status: 'rendering',
                  currentFrame: totalFrames,
                  totalFrames: totalFrames,
                  progress: muxProgressPercent(secondsWritten, exportDurationSec),
                  message: 'Writing the final file...',
                }).catch(err => console.warn('[export] progress tick dropped', err));
              }
              : undefined,
          );
        } catch (error) {
          // A killed FFmpeg exits non-zero, which arrives here as an ordinary
          // failure. It is not one — it is what cancelling looks like from
          // this side, and reporting "Export failed" for a cancellation the
          // user asked for is worse than saying nothing.
          if (exportCancelledRef.current) throw new ExportCancelled();
          throw error;
        } finally {
          // In a finally because a failed mux used to leave its intermediate
          // behind, and at 4K those are gigabytes each.
          await discardTempFile(tempVideoPath);
        }
      } else {
        // The encoded bytes are already the finished file — so this is the
        // point of no return for the direct path.
        if (exportCancelledRef.current) throw new ExportCancelled();
        writtenPath = await writeExportFile(exportSettings.outputPath, buffer);
      }

      if (exportWindow) {
        await exportWindow.emit(WINDOW_EVENTS.exportComplete, writtenPath);
      }

      const warning = mediaWarningMessage(undecodableAudio, frozenVideo);
      if (warning) {
        await showDialogWindow(warning, 'warning')
          .catch(err => console.error('Error showing dialog:', err));
      }

    } catch (error) {
      const cancelled = error instanceof ExportCancelled;
      if (!cancelled) console.error('Export error:', error);

      // Best-effort notification — a failure here must not mask the original
      // export error rethrown below.
      try {
        const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
        const exportWindow = await WebviewWindow.getByLabel(WINDOW_LABELS.export);

        if (exportWindow) {
          await exportWindow.emit(WINDOW_EVENTS.exportProgress, {
            status: cancelled ? 'cancelled' : 'error',
            currentFrame: 0,
            totalFrames: 0,
            progress: 0,
            message: cancelled
              ? 'Export cancelled. No file was written.'
              : (error instanceof Error ? error.message : 'Export failed'),
          });
        }
      } catch (emitError) {
        console.error('[Editor] Failed to report export error to export window:', emitError);
      }
      throw error;
    } finally {
      // Put the scene back where the user left it, whether or not we succeeded.
      // Suppression is restored first: it re-evaluates on its own, and the seek
      // below has to be the last word on what the viewport shows.
      if (animationsWereSuppressed) {
        currentRuntime.setAnimationsSuppressed(true);
      }
      const restoreTime = useTimelineStore.getState().currentTime;
      currentRuntime.seekAll(restoreTime);
      if (wasPlaying) {
        useTimelineStore.getState().play();
        currentRuntime.resumeAll(restoreTime);
      }
    }
  };

  const handleOpenExport = async () => {
    try {
      const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');

      // Raised rather than rebuilt when it is already open, as
      // `handleOpenSettings` below already does. Without it a second click
      // asked for a label that exists, which Tauri answers with a
      // `tauri://error` — logged to a console the release build cannot open,
      // while the window the user was asking for sat behind the editor
      // untouched.
      const open = await WebviewWindow.getByLabel(WINDOW_LABELS.export);
      if (open) {
        await open.show();
        await open.setFocus();
        return;
      }

      const exportWindow = new WebviewWindow(WINDOW_LABELS.export, {
        url: 'export.html',
        title: 'Export Animation',
        width: WINDOW_SIZES.exportWidth,
        height: WINDOW_SIZES.exportHeight,
        resizable: false,
        center: true,
        alwaysOnTop: true,
        visible: false,
      });

      // Nothing is pushed at the new window. It asks once its listener is live,
      // which is the only moment either side can know the answer will arrive.
      exportWindow.once('tauri://error', (e) => {
        console.error('[Editor] Export window failed to create:', e);
      }).catch(err => console.error('[Editor] Failed to watch export window:', err));
    } catch (error) {
      console.error('Error opening export window:', error);
      setError(error instanceof Error ? error.message : 'Failed to open export window');
    }
  };

  /**
   * What the export dialog should open on.
   *
   * Seeded from the scene on screen, which is the one being exported — its
   * canvas and its running time, with the frame rate and background coming from
   * the project.
   */
  const exportSettingsForActiveScene = () => {
    const settings = useProjectStore.getState().projectSettings;
    const scene = getActiveScene();
    const dimensions = sceneDimensions(scene);
    return {
      aspectRatio: scene?.aspectRatio ?? settings.aspectRatio,
      width: dimensions.width,
      height: dimensions.height,
      fps: settings.defaultFPS || 30,
      backgroundColor: settings.backgroundColor || DEFAULT_BACKGROUND_COLOR,
      includeAudio: true,
      totalDuration: sceneDuration(scene, settings),
    };
  };

  /**
   * Hands the scene's current geometry to the export window, if one is open.
   *
   * `seededExportRef` records what it was told, because the window has no way to
   * notice the editor moved afterwards: it asks once, when it opens, and is then
   * left alone.
   */
  const sendExportSettings = async () => {
    const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
    const target = await WebviewWindow.getByLabel(WINDOW_LABELS.export);
    if (!target) return;
    const settings = exportSettingsForActiveScene();
    await target.emit(WINDOW_EVENTS.loadExportSettings, settings);
    seededExportRef.current = settings;
  };

  // Re-seeds an export window that was left open across a scene switch or a
  // canvas resize. Without it the render clips to the geometry the window opened
  // on and writes the cropped result successfully — see `exportSeedIsStale`.
  // The scene's own ratio and the project default are both watched because the
  // seed falls back from one to the other.
  useEffect(() => {
    if (!exportSeedIsStale(seededExportRef.current, exportSettingsForActiveScene())) return;
    sendExportSettings().catch(err =>
      console.error('[Editor] Failed to re-seed export settings:', err));
  }, [activeScene?.aspectRatio, projectSettings.aspectRatio]);

  /**
   * The project settings as the settings window should show them.
   *
   * Duration and canvas size live on the scene now, so the stored project
   * values — which are only the defaults new scenes start from — would show the
   * user something other than what they are editing.
   */
  const settingsForActiveScene = (): ProjectSettings => {
    const settings = useProjectStore.getState().projectSettings;
    const scene = getActiveScene();
    return scene
      ? { ...settings, defaultDuration: scene.duration, aspectRatio: scene.aspectRatio }
      : settings;
  };

  const handleOpenSettings = async () => {
    try {
      const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
      const currentProjectSettings = settingsForActiveScene();

      let settingsWindow = await WebviewWindow.getByLabel(WINDOW_LABELS.projectSettings);

      if (settingsWindow) {
        await settingsWindow.show();
        await settingsWindow.setFocus();
        await settingsWindow.emit(WINDOW_EVENTS.loadProjectSettings, currentProjectSettings);
      } else {
        settingsWindow = new WebviewWindow(WINDOW_LABELS.projectSettings, {
          url: 'projectsettings.html',
          title: 'Project Settings',
          width: WINDOW_SIZES.projectSettingsWidth,
          height: WINDOW_SIZES.projectSettingsHeight,
          resizable: false,
          center: true,
          visible: false,
        });

        // Nothing is pushed at the new window. It asks once its listener is
        // live, which is the only moment either side can know it will arrive;
        // guessing at a delay here is what left a cold start showing defaults.
        settingsWindow.once('tauri://error', (e) => {
          console.error('[Editor] Settings window failed to create:', e);
        }).catch(err => console.error('[Editor] Failed to watch settings window:', err));
      }
    } catch (error) {
      console.error('Error opening settings window:', error);
      setError(error instanceof Error ? error.message : 'Failed to open settings window');
    }
  };

  const handleClose = async () => {
    try {
      // Straight to the same request the title bar's X raises, so the unsaved
      // guard below is the one place that decides whether closing happens.
      await appWindow.close();
    } catch (error) {
      console.error('Error closing editor:', error);
    }
  };


  if (isLoading) {
    return (
      <div className={`flex h-screen items-center justify-center bg-background ${appSettings.theme}`}>
        <div className="text-center">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent mx-auto mb-4" />
          <p className="text-sm text-muted-foreground">Loading Editor...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex h-screen items-center justify-center bg-background p-4">
        <Alert variant="destructive" className="max-w-md">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <div
      className={`flex h-screen flex-col bg-background overflow-hidden ${appSettings.theme}`}
      data-theme={appSettings.theme}
      onContextMenu={(e) => e.preventDefault()}
    >
      <CustomMenuBar onOpenExport={handleOpenExport} onOpenSettings={handleOpenSettings} />
      <ErrorBoundary>
        <Toolbar onOpenExport={handleOpenExport} onClose={handleClose} onOpenSettings={handleOpenSettings} />
      </ErrorBoundary>

      <Dock />

      {/* Mounted here, not in the scene panel: the canvas opens this same menu,
          and a dockable panel is allowed to be closed. */}
      <SceneContextMenu />
    </div>
  );



}