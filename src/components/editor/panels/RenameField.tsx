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
import { cn } from '@/lib/core/utils';
import { useEditorStore } from '@/stores/editorStore';

/**
 * A label that becomes a text box when this thing is the one being renamed.
 *
 * Driven entirely by the store's `renamingId` rather than by local state, so
 * every way of asking for a rename — double-clicking the label, the context
 * menu, F2 from anywhere — arrives at the same input. Local state would mean
 * the menu and the keyboard needed a second route into a field only the label
 * could open.
 *
 * Shared by the scene rows and the animation cards, which name different things
 * but do it identically; the two class name props are the whole of the
 * difference between them.
 */

export interface RenameFieldProps {
    /** Id of the object or animation being named. */
    id: string;
    /** What it is called now, which is what the label reads. */
    value: string;
    /**
     * What the box starts out holding, when that is not the label.
     *
     * An animation's label falls back to its type, and starting the box with
     * that would make the user clear a word they never typed before they can
     * type their own.
     */
    editValue?: string;
    placeholder?: string;
    /**
     * Given the trimmed name, or undefined when the box was emptied, and only
     * when it differs from what was there. Emptying means different things — an
     * object keeps its name, an animation goes back to its type — so the caller
     * decides rather than this.
     */
    onCommit: (name: string | undefined) => void;
    /**
     * Width of the open box, which its host has to decide.
     *
     * The default grows into whatever the row has spare, which is right for a
     * full-width list row. A header sized to its own contents has no spare
     * room to grow into, and a growing box there collapses to nothing — so
     * those pass a width instead.
     */
    wrapperClassName?: string;
    textClassName?: string;
    inputClassName?: string;
}

export function RenameField({
    id,
    value,
    editValue,
    placeholder,
    onCommit,
    wrapperClassName = 'flex-1 min-w-0',
    textClassName,
    inputClassName,
}: RenameFieldProps) {
    const authored = editValue ?? value;
    const renaming = useEditorStore(state => state.renamingId === id);
    const beginRename = useEditorStore(state => state.beginRename);
    const endRename = useEditorStore(state => state.endRename);

    const [draft, setDraft] = useState(authored);
    // Escape has to leave without committing, and it leaves by blurring — so
    // the blur handler is told beforehand rather than having to work out which
    // of the two ways out it is serving.
    const abandoned = useRef(false);

    useEffect(() => {
        if (renaming) setDraft(authored);
    }, [renaming, authored]);

    const handleBlur = (): void => {
        if (!abandoned.current) {
            const trimmed = draft.trim();
            if (trimmed !== authored) onCommit(trimmed || undefined);
        }
        abandoned.current = false;
        endRename();
    };

    const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>): void => {
        if (event.key === 'Enter') {
            event.currentTarget.blur();
        } else if (event.key === 'Escape') {
            // Before the blur, and this order is the whole point. `EditorLayer`
            // decides whether Escape is for it by asking what has focus, and
            // blurring first answers that question wrongly — the field is gone
            // by the time it looks, so abandoning a rename also cleared the
            // selection and dropped out of shape-edit mode.
            event.stopPropagation();
            abandoned.current = true;
            event.currentTarget.blur();
        }
    };

    if (!renaming) {
        return (
            <span
                className={cn('flex-1 min-w-0 truncate', textClassName)}
                onDoubleClick={(event) => {
                    event.stopPropagation();
                    beginRename(id);
                }}
            >
                {value}
            </span>
        );
    }

    return (
        <span className={wrapperClassName}>
            <input
                type="text"
                value={draft}
                size={1}
                autoFocus
                placeholder={placeholder}
                onFocus={(event) => event.currentTarget.select()}
                onChange={(event) => setDraft(event.target.value)}
                onBlur={handleBlur}
                onKeyDown={handleKeyDown}
                // The row underneath selects, drags and opens a menu; none of
                // that should happen while the pointer is placing a caret.
                onClick={(event) => event.stopPropagation()}
                onMouseDown={(event) => event.stopPropagation()}
                onDoubleClick={(event) => event.stopPropagation()}
                onContextMenu={(event) => event.stopPropagation()}
                className={cn(
                    'w-full min-w-0 bg-transparent border-0 border-b border-primary',
                    'focus:ring-0 text-foreground focus:outline-none cursor-text',
                    inputClassName,
                )}
            />
        </span>
    );
}
