/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useEffect, useRef } from 'react';
import { useRuntimeStore, useActiveScene } from '@/stores/runtimeStore';
import { useEditorStore } from '@/stores/editorStore';
import { EditorLayer } from './EditorLayer';
import { cn } from '@/lib/core/utils';
import { commandClickLabel } from '@/lib/interaction/shortcuts';
import { useProjectStore } from '@/stores/projectStore';
import { useFileSystem } from '@/hooks/useFileSystem';
import { showDialogWindow } from '@/lib/platform/tauri';
import { useWindowCommunication } from '@/hooks/useWindowCommunication';
import { showsAnimations } from '@/lib/core/editorMode';
import { sceneDimensions } from '@/lib/scene/sceneDimensions';
import { WINDOW_EVENTS, WINDOW_LABELS } from '@/lib/core/constants';

interface StageProps {
  className?: string;
}

export function Stage({ className }: StageProps) {
  const loadingRef = useRef<boolean>(false);
  const initRuntime = useRuntimeStore((s) => s.initRuntime);
  const destroyRuntime = useRuntimeStore((s) => s.destroy);
  const runtime = useRuntimeStore((s) => s.runtime);
  const pendingProjectPath = useRuntimeStore((s) => s.pendingProjectPath);
  const setPendingProjectPath = useRuntimeStore((s) => s.setPendingProjectPath);
  const editorMode = useEditorStore((s) => s.editorMode);
  const toolMode = useEditorStore((s) => s.toolMode);
  const editingShapeId = useEditorStore((s) => s.editingShapeId);
  const morphEditingAnimId = useEditorStore((s) => s.morphEditingAnimId);
  const isShapeEditMode = editingShapeId !== null || toolMode === 'edit-shape' || toolMode === 'draw-shape' || morphEditingAnimId !== null;
  const { projectSettings } = useProjectStore();
  // The canvas belongs to the scene, so the readout follows whichever scene is
  // being edited rather than the project's default for new ones.
  const stageDimensions = sceneDimensions(useActiveScene());
  // Design mode is named first: it changes what the viewport is showing, where
  // the sub-modes underneath only change what the pointer does.
  const modeLabel =
    editorMode === 'preview' ? 'Preview'
      : editorMode === 'design' ? (isShapeEditMode ? 'Design · Shape Edit' : 'Design')
        : morphEditingAnimId ? 'Morph Animation'
          : isShapeEditMode ? 'Shape Edit'
            : 'Edit';
  const { loadProjectFromPath } = useFileSystem();
  const { sendMessage } = useWindowCommunication();
  const setCurrentProjectPath = useProjectStore((s) => s.setCurrentProjectPath);

  // Creation and destruction are paired here rather than split across this
  // component and the page above it. They used to be, and the runtime survived
  // only because React happens to run every cleanup before any re-mount — an
  // ordering guarantee neither half of the pair mentioned.
  useEffect(() => {
    initRuntime(projectSettings.aspectRatio);
    return () => destroyRuntime();
  }, [initRuntime, destroyRuntime]);

  // A runtime is born evaluating animations. Design mode has to be re-applied
  // to any new one — a re-mount, or the runtime being rebuilt underneath a mode
  // the user set before it existed — or the viewport would quietly disagree
  // with the mode the toolbar is showing.
  useEffect(() => {
    if (!runtime) return;
    runtime.setAnimationsSuppressed(!showsAnimations(editorMode));
  }, [runtime, editorMode]);

  useEffect(() => {
    console.log('[Canvas] Pending project check - runtime:', !!runtime, 'pendingPath:', pendingProjectPath, 'loading:', loadingRef.current);

    if (runtime && pendingProjectPath && !loadingRef.current) {
      loadingRef.current = true;
      console.log('[Canvas] Loading pending project:', pendingProjectPath);

      loadProjectFromPath(pendingProjectPath)
        .then(async (success) => {
          if (success) {
            console.log('[Canvas] Pending project loaded successfully');
            setPendingProjectPath(null);
          } else {
            console.error('[Canvas] Failed to load pending project');
            await showDialogWindow('Failed to load project', 'error');
            // Clearing the path is what retitles the window: with no project
            // open it reverts to the untitled name.
            setCurrentProjectPath(null);
            setPendingProjectPath(null);
            // The launcher is usually closed by the time the editor is
            // loading a project, so this is expected to find no window; the
            // list is read fresh whenever it next opens.
            await sendMessage(WINDOW_LABELS.launcher, WINDOW_EVENTS.refreshProjects, {})
              .catch(() => { });
          }
        })
        .catch((err) => {
          console.error('[Canvas] Error loading pending project:', err);
        })
        .finally(() => {
          loadingRef.current = false;
        });
    }
  }, [runtime, pendingProjectPath]);

  return (
    <div
      className={cn('relative h-full w-full overflow-hidden bg-[var(--canvas-bg)] flex items-center justify-center', className)}
      onContextMenu={(e) => e.preventDefault()}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          const state = useEditorStore.getState();
          if (state.morphEditingAnimId) {
            state.stopMorphEditing();
          } else if (state.editingShapeId || state.toolMode === 'edit-shape') {
            state.setEditingShapeId(null);
            state.setToolMode('select');
          }
        }
      }}
    >
      {runtime && (
        <EditorLayer
          runtime={runtime}
          className={cn('absolute inset-0', editorMode === 'preview' ? 'pointer-events-none' : 'pointer-events-auto')}
        />
      )}

      <div className="absolute top-4 left-4 flex flex-col gap-2 z-10">
        <div className="text-xs text-[#a1a1a1] bg-black/50 px-2 py-1 rounded pointer-events-none">
          <div>
            Canvas: {stageDimensions.width}x{stageDimensions.height}
          </div>
          <div>Mode: {modeLabel}</div>
        </div>
        {isShapeEditMode && !morphEditingAnimId && (
          <div className="text-xs text-[#a1a1a1] bg-black/50 px-2 py-1 rounded pointer-events-none">
            <div>
              <span className="font-medium text-white">Click:</span> Add point to active path
            </div>
            <div>
              <span className="font-medium text-white">Backspace:</span> Delete selected point(s)
            </div>
            <div>
              <span className="font-medium text-white">Shift + Click:</span> Select multiple points
            </div>
            <div>
              <span className="font-medium text-white">{commandClickLabel()}:</span> Start new sub-path
            </div>
          </div>
        )}
        {morphEditingAnimId && (
          <div className="text-xs text-[#a1a1a1] bg-black/50 px-2 py-1 rounded pointer-events-none">
            <div>Drag nodes of any sub-path to adjust morph keyframe target</div>
          </div>
        )}
      </div>
    </div>
  );
}
