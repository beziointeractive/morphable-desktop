/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useState, useEffect, useRef } from 'react';
import { listen, UnlistenFn } from '@tauri-apps/api/event';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { showDialogWindow, sendToWindow } from '@/lib/platform/tauri';
import { Button } from '@/components/ui/button';
import { ExportSettings as ExportSettingsComponent } from '@/components/export/ExportSettings';
import { ProgressBar } from '@/components/export/ProgressBar';
import { Download } from 'lucide-react';
import type { ExportSettings, ExportProgress } from '@/engine/Types';
import { useSettings } from '@/hooks/useSettings';
import { useWindowReveal } from '@/hooks/useWindowReveal';
import { ScrollArea } from '@/components/ui/scroll-area';
import { FormatSelector } from '@/components/export/FormatSelector';

import { DEFAULT_BACKGROUND_COLOR, WINDOW_EVENTS, WINDOW_LABELS } from '@/lib/core/constants';
import { aspectDimensions } from '@/lib/scene/sceneDimensions';
import { withExportExtension } from '@/lib/export/exportEncoding';
const appWindow = getCurrentWebviewWindow()

export function Export() {
  const { appSettings, themeReady } = useSettings();
  const [listenersReady, setListenersReady] = useState(false);
  useWindowReveal(themeReady && listenersReady);
  const [settings, setSettings] = useState<ExportSettings>({
    format: 'mp4',
    fps: 30,
    width: 1920,
    height: 1080,
    quality: 80,
    outputPath: '',
    backgroundColor: DEFAULT_BACKGROUND_COLOR,
    includeAudio: true,
    aspectRatio: 'youtube_video',
  });

  const [progress, setProgress] = useState<ExportProgress>({
    status: 'idle',
    currentFrame: 0,
    totalFrames: 0,
    progress: 0,
  });

  // Read by the close handler, which is registered once and would otherwise
  // capture whatever status happened to be current when it was.
  const progressRef = useRef(progress);
  progressRef.current = progress;

  useEffect(() => {
    const unlisteners: UnlistenFn[] = [];

    const setupListeners = async () => {
      try {
        unlisteners.push(await listen(WINDOW_EVENTS.exportProgress, (event) => {
          const data = event.payload as ExportProgress;
          setProgress(data);
        }));

        unlisteners.push(await listen(WINDOW_EVENTS.exportComplete, (event) => {
          const outputPath = event.payload as string;
          setProgress({
            status: 'complete',
            currentFrame: 0,
            totalFrames: 0,
            progress: 100,
            outputPath,
          });
        }));

        unlisteners.push(await listen<ExportSettings>(WINDOW_EVENTS.loadExportSettings, (event) => {
          const initialSettings = event.payload;
          console.log('Received initial export settings:', initialSettings);
          const fps = initialSettings.fps || 30;
          const totalDuration = initialSettings.totalDuration || 10000;
          const calculatedEndFrame = Math.round((totalDuration / 1000) * fps);

          const aspectRatio = initialSettings.aspectRatio || 'youtube_video';
          const baseDims = aspectDimensions(aspectRatio);

          setSettings(prev => ({
            ...prev,
            aspectRatio: aspectRatio,
            width: initialSettings.width || baseDims.width,
            height: initialSettings.height || baseDims.height,
            fps: fps,
            backgroundColor: initialSettings.backgroundColor || prev.backgroundColor,
            includeAudio: initialSettings.includeAudio !== undefined ? initialSettings.includeAudio : prev.includeAudio,
            startFrame: 0,
            endFrame: calculatedEndFrame,
            totalDuration: totalDuration,
          }));
        }));

        console.log('Export window listeners setup');

        // Only now that the listener above is live is it safe to ask. The
        // editor cannot know when this window became able to receive, so
        // anything it sent on its own initiative could arrive first and be
        // dropped — which left the dialog offering 1920x1080 at 30fps whatever
        // the scene actually was.
        await sendToWindow(WINDOW_LABELS.editor, WINDOW_EVENTS.requestExportSettings, {});
      } catch (err) {
        console.error('Error setting up export listeners:', err);
      } finally {
        // The window is created hidden — reveal it once listeners are ready
        // (or when fallback timer triggers), even if a listener failed.
        setListenersReady(true);
      }
    };

    setupListeners().catch(err => console.error('Error setting up export listeners:', err));

    return () => {
      unlisteners.forEach(unlisten => unlisten());
    };
  }, []);

  // The window title bar bypasses the footer button entirely, and the editor
  // has no way to notice the window went away, so the render would have carried
  // on to completion and written a file nobody was waiting for.
  useEffect(() => {
    let unlisten: UnlistenFn | undefined;

    appWindow.onCloseRequested(async () => {
      const { status } = progressRef.current;
      if (status === 'rendering' || status === 'encoding' || status === 'cancelling') {
        await requestCancel();
      }
    })
      .then(fn => { unlisten = fn; })
      .catch(err => console.error('Error watching for export window close:', err));

    return () => unlisten?.();
  }, []);

  const handleStartExport = async () => {
    if (!settings.outputPath) {
      // Not awaited (we bail out immediately), so handle rejection locally.
      showDialogWindow('Please select an output path', 'warning').catch(err => console.error('Error showing dialog:', err));
      return;
    }

    try {
      const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
      const editorWindow = await WebviewWindow.getByLabel(WINDOW_LABELS.editor);

      if (editorWindow) {
      await editorWindow.emit(WINDOW_EVENTS.startExport, settings);

        setProgress({
          status: 'rendering',
          currentFrame: 0,
          totalFrames: 0,
          progress: 0,
          message: 'Starting export...',
        });
      } else {
        throw new Error('Editor window not found');
      }
    } catch (error) {
      console.error('Error starting export:', error);
      setProgress({
        status: 'error',
        currentFrame: 0,
        totalFrames: 0,
        progress: 0,
        message: error instanceof Error ? error.message : 'Export failed',
      });
    }
  };

  const isBusy = progress.status === 'rendering' || progress.status === 'encoding';

  /**
   * Tells the editor to stop the render it is running for us.
   *
   * Reports whether the request was actually delivered. Nothing else can tell:
   * this window waits for the editor to answer with a `cancelled` or `error`
   * progress event, so a request that never arrived means an answer that never
   * comes — and the window sat at "Cancelling…" with both buttons disabled and
   * no way left to dismiss it.
   */
  const requestCancel = async (): Promise<boolean> => {
    try {
      const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
      const editorWindow = await WebviewWindow.getByLabel(WINDOW_LABELS.editor);
      if (!editorWindow) return false;
      await editorWindow.emit(WINDOW_EVENTS.cancelExport, {});
      return true;
    } catch (error) {
      console.error('Error requesting export cancellation:', error);
      return false;
    }
  };

  const handleClose = async () => {
    try {
      // A second press closes regardless. The first press is a polite cancel
      // that waits for the editor to confirm; if that confirmation cannot
      // arrive, this is the only way out of the window.
      if (progress.status === 'cancelling') {
        await appWindow.close();
        return;
      }

      // Closing used to leave the render running in the editor with nowhere to
      // report to, so the button read as a cancel while the machine kept
      // working. It now stops the render and stays open to confirm it.
      if (isBusy) {
        setProgress(prev => ({ ...prev, status: 'cancelling', message: 'Cancelling…' }));
        // Nobody is rendering for us if the editor has gone, so there is
        // nothing to wait for and no reason to hold the window open.
        if (!await requestCancel()) await appWindow.close();
        return;
      }
      await appWindow.close();
    } catch (error) {
      console.error('Error cancelling export:', error);
    }
  };

  const canExport = Boolean(settings.outputPath) && !isBusy && progress.status !== 'cancelling';

  return (
    <div className={`flex h-screen flex-col bg-background ${appSettings.theme} dark:text-accent-foreground`} onContextMenu={(e) => e.preventDefault()}>
      <ScrollArea className="flex-1 min-h-0 p-4">
        <div className="mx-auto max-w-2xl space-y-4 pr-3">
          <FormatSelector
            value={settings.format}
            onValueChange={(format) => setSettings({
              ...settings,
              format,
              outputPath: withExportExtension(settings.outputPath, format),
            })}
          />

          <ExportSettingsComponent settings={settings} onSettingsChange={setSettings} />

          <ProgressBar progress={progress} />
        </div>
      </ScrollArea>

      <div className="border-t p-4">
        <div className="mx-auto max-w-2xl flex gap-2">
          <Button onClick={handleStartExport} disabled={!canExport} className="flex-1">
            <Download className="mr-2 h-4 w-4" />
            {isBusy ? 'Exporting...' : 'Start Export'}
          </Button>
          <Button
            variant="secondary"
            onClick={handleClose}
          >
            {progress.status === 'cancelling' ? 'Close Anyway' : isBusy ? 'Cancel Export' : 'Close'}
          </Button>
        </div>
      </div>
    </div>
  );
}