/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useMemo } from 'react';
import { useEditorStore } from '@/stores/editorStore';
import type { EditContext } from '@/lib/interaction/editRouting';

/**
 * Marks a subtree as one of the editor's working surfaces.
 *
 * Spread onto a panel's root: `<Panel {...useEditContextProps('timeline')}>`.
 * The shortcut router asks the store where the user is rather than each panel
 * binding its own keys, which is how two handlers end up fighting over Ctrl+V.
 *
 * Both listeners are in the capture phase, so an inner surface claims focus
 * after the outer one it sits in and wins — the animation list inside the
 * property panel is exactly that case.
 */
export function useEditContextProps(context: EditContext) {
    return useMemo(() => {
        const claim = () => useEditorStore.getState().setFocusContext(context);
        // Pointer for the mouse, focus for the keyboard: tabbing into a panel is
        // as much a statement about where the user is working as clicking it.
        return { onPointerDownCapture: claim, onFocusCapture: claim };
    }, [context]);
}
