/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useRef } from 'react';
import { FolderPlus, Shapes, UnfoldVertical } from 'lucide-react';
import { useEditorStore } from '@/stores/editorStore';
import { useRuntimeStore } from '@/stores/runtimeStore';
import { canConvertSvgObjectToShape, convertSvgObjectsToShapes, type SvgToShapeResult } from '@/lib/svg/svgObjectToShape';
import { showDialogWindow } from '@/lib/platform/tauri';
import { shortcutLabel } from '@/lib/interaction/shortcuts';
import { ContextMenuItem, ContextMenuSeparator, ObjectContextMenu } from './ContextMenu';

/**
 * The right-click menu for scene objects.
 *
 * Two surfaces open it — the scene list and the canvas — so it is mounted by
 * the editor rather than by either of them. Living inside the scene panel is
 * what broke it: panels are dockable and closable, and with the scene list
 * closed a right-click on the canvas set the menu state with nothing left
 * mounted to draw it. Nothing here reads panel-local state, so the move costs
 * nothing.
 *
 * Exactly one instance may exist: `owner` is what keeps the four editor menus
 * from all answering the same right-click, and two surfaces claiming 'scene'
 * would both draw.
 */
export function SceneContextMenu() {
  const objects = useRuntimeStore(s => s.objects);
  const groupObjects = useRuntimeStore(s => s.groupObjects);
  const ungroupObjects = useRuntimeStore(s => s.ungroupObjects);
  const selectedIds = useEditorStore(s => s.selectedIds);
  const setContextMenu = useEditorStore(s => s.setContextMenu);

  // Same action as the Properties panel button — offered here so it also works
  // from a right-click on the canvas, which shares this menu.
  const convertibleSvgIds = objects
    .filter(o => selectedIds.includes(o.id) && canConvertSvgObjectToShape(o))
    .map(o => o.id);

  // The conversion runs on the SVG import worker, so this handler awaits; the
  // menu closes once the batch has landed, as it did when the work was
  // synchronous. The ref guards a second click landing while the first batch
  // is still in flight.
  const convertingRef = useRef(false);
  const handleConvertSvgsToShapes = async () => {
    if (convertingRef.current) return;
    convertingRef.current = true;
    try {
      const results = await convertSvgObjectsToShapes(convertibleSvgIds);
      const failure = results.find((r): r is Extract<SvgToShapeResult, { ok: false }> => !r.ok);
      if (failure) void showDialogWindow(failure.message, 'error');
    } finally {
      setContextMenu(null);
      convertingRef.current = false;
    }
  };

  // Copy, Paste, Duplicate and Delete come from the shared menu; the scene
  // actions only this menu can offer are slotted in.
  return (
    <ObjectContextMenu owner="scene">
      {convertibleSvgIds.length > 0 && (
        <>
          <ContextMenuSeparator />
          <ContextMenuItem
            label={convertibleSvgIds.length > 1 ? 'Convert to Shapes' : 'Convert to Shape'}
            shortcut=""
            icon={<Shapes className="h-3.5 w-3.5" />}
            onClick={handleConvertSvgsToShapes}
          />
        </>
      )}
      <ContextMenuSeparator />
      <ContextMenuItem
        label="Group"
        shortcut={shortcutLabel('G')}
        icon={<FolderPlus className="h-3.5 w-3.5" />}
        onClick={() => {
          groupObjects(selectedIds);
          setContextMenu(null);
        }}
        disabled={selectedIds.length < 2}
      />
      <ContextMenuItem
        label="Ungroup"
        shortcut={shortcutLabel('G', { shift: true })}
        icon={<UnfoldVertical className="h-3.5 w-3.5" />}
        onClick={() => {
          ungroupObjects(selectedIds);
          setContextMenu(null);
        }}
        disabled={!objects.some(o => selectedIds.includes(o.id) && o.props.groupId)}
      />
    </ObjectContextMenu>
  );
}
