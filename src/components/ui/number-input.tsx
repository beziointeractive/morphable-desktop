/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import * as React from 'react';

import { Input } from '@/components/ui/input';
import {
    advanceScrub,
    COARSE_MULTIPLIER,
    DEFAULT_PIXELS_PER_STEP,
    DRAG_THRESHOLD_PX,
    readNumber,
    scrubBounds,
    scrubMultiplier,
    type ScrubBounds,
} from '@/lib/interaction/numberScrub';
import { clamp, cn } from '@/lib/core/utils';

/** One in-flight scrub gesture. */
interface ScrubGesture {
    pointerId: number;
    /** Where the press landed, for the click-versus-drag test. */
    originX: number;
    /** Previous move position, so each move contributes only its own delta. */
    lastX: number;
    /** The value at sub-step precision, carried between moves. */
    raw: number;
    bounds: ScrubBounds;
    /** False until the pointer has travelled past {@link DRAG_THRESHOLD_PX}. */
    active: boolean;
}

/** Body styles the gesture overrides, restored when it ends. */
interface StashedBodyStyle {
    cursor: string;
    userSelect: string;
}

/**
 * Writes a value into the DOM node and lets React see it as a normal edit.
 *
 * React tracks the last value it rendered and swallows a change event whose
 * value it believes is already current, so assigning `element.value` directly
 * is dropped silently. Going through the prototype setter updates the node
 * without touching that tracker, and the dispatched event then reaches the
 * element's own `onChange` — which is the point. Every call site keeps the
 * parse, clamp and undo-command handling it already had, and none of them need
 * to know that a drag rather than the keyboard produced the value.
 */
function emitChange(element: HTMLInputElement, value: string): void {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
}

export interface NumberInputProps extends React.ComponentProps<'input'> {
    /** Set false for a box that should stay keyboard-only. */
    scrub?: boolean;
    /** Pixels of drag per `step`. Lower numbers move the value faster. */
    scrubSensitivity?: number;
    /** Marker pinned inside the right edge, e.g. `%`. Not part of the value. */
    suffix?: string;
    /**
     * Layout classes for the field as a whole — its width, how it flexes.
     *
     * Only meaningful alongside `suffix`: the marker has to be positioned
     * against something, so that is the one case where the box becomes a
     * wrapper around the input rather than the input itself. Without a suffix
     * there is no wrapper, and layout classes belong on `className`.
     */
    wrapperClassName?: string;
}

/**
 * A number box that can also be dragged sideways to change its value.
 *
 * Visually and API-wise it is the plain {@link Input} it replaces — same
 * markup, same classes, same controlled `value`/`onChange` contract — so a
 * call site swaps the component name and nothing else. Drag right to raise the
 * value and left to lower it. Shift multiplies the step by
 * {@link COARSE_MULTIPLIER}, Alt divides it by ten, and `min`, `max` and `step`
 * are honoured from the element's own attributes.
 *
 * A press only becomes a scrub once it has travelled {@link DRAG_THRESHOLD_PX};
 * short of that it falls back to focusing the box and selecting its contents,
 * so clicking to type still works. A box that already has focus is left alone
 * entirely, because dragging inside a focused field means selecting text.
 */
export function NumberInput({
    scrub = true,
    scrubSensitivity = DEFAULT_PIXELS_PER_STEP,
    suffix,
    wrapperClassName,
    className,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    ...props
}: NumberInputProps) {
    const gesture = React.useRef<ScrubGesture | null>(null);
    const stashedBodyStyle = React.useRef<StashedBodyStyle | null>(null);
    const scrubbable = scrub && !props.disabled && !props.readOnly;

    const restoreBodyStyle = React.useCallback((): void => {
        const stashed = stashedBodyStyle.current;
        if (!stashed) return;
        stashedBodyStyle.current = null;
        document.body.style.cursor = stashed.cursor;
        document.body.style.userSelect = stashed.userSelect;
    }, []);

    // An unmount mid-drag — a panel section collapsing under the pointer —
    // would otherwise leave the whole window stuck on the resize cursor.
    React.useEffect(() => restoreBodyStyle, [restoreBodyStyle]);

    const handlePointerDown = (event: React.PointerEvent<HTMLInputElement>): void => {
        onPointerDown?.(event);
        const element = event.currentTarget;
        if (
            !scrubbable ||
            event.button !== 0 ||
            event.defaultPrevented ||
            document.activeElement === element
        ) {
            return;
        }

        // Suppresses the focus and the text selection a press would otherwise
        // start. Both are handed back on pointerup if this turns out to be a
        // click rather than a drag.
        event.preventDefault();
        element.setPointerCapture(event.pointerId);

        const bounds = scrubBounds(props);
        gesture.current = {
            pointerId: event.pointerId,
            originX: event.clientX,
            lastX: event.clientX,
            // An empty box — a mixed selection, or a cleared field — scrubs
            // from zero, or from the floor where the field has one.
            raw: clamp(readNumber(element.value, 0), bounds.min, bounds.max),
            bounds,
            active: false,
        };
    };

    const handlePointerMove = (event: React.PointerEvent<HTMLInputElement>): void => {
        onPointerMove?.(event);
        const current = gesture.current;
        if (!current || event.pointerId !== current.pointerId) return;

        const deltaX = event.clientX - current.lastX;
        current.lastX = event.clientX;

        if (!current.active) {
            if (Math.abs(event.clientX - current.originX) < DRAG_THRESHOLD_PX) return;
            // The travel spent reaching the threshold is deliberately dropped,
            // so the value does not jump on the move that starts the scrub.
            current.active = true;
            stashedBodyStyle.current = {
                cursor: document.body.style.cursor,
                userSelect: document.body.style.userSelect,
            };
            document.body.style.cursor = 'ew-resize';
            document.body.style.userSelect = 'none';
            return;
        }

        const position = advanceScrub(
            current.raw,
            deltaX,
            scrubSensitivity,
            scrubMultiplier(event),
            current.bounds,
        );
        current.raw = position.raw;

        const next = String(position.value);
        if (next !== event.currentTarget.value) emitChange(event.currentTarget, next);
    };

    const endGesture = (event: React.PointerEvent<HTMLInputElement>): void => {
        const current = gesture.current;
        if (!current || event.pointerId !== current.pointerId) return;
        gesture.current = null;
        restoreBodyStyle();
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
        }
        // Never travelled far enough to be a drag, so honour it as the click
        // the pointerdown handler suppressed.
        if (!current.active) {
            event.currentTarget.focus();
            event.currentTarget.select();
        }
    };

    const handlePointerUp = (event: React.PointerEvent<HTMLInputElement>): void => {
        onPointerUp?.(event);
        endGesture(event);
    };

    const handlePointerCancel = (event: React.PointerEvent<HTMLInputElement>): void => {
        onPointerCancel?.(event);
        endGesture(event);
    };

    const field = (
        <Input
            type="number"
            {...props}
            // The resize cursor is the only thing announcing that the box
            // scrubs. It gives way to the caret once the box has focus, where
            // a drag selects text and no longer scrubs. A call site's own
            // cursor class still wins, since twMerge takes the later one.
            className={cn(
                scrubbable && 'cursor-ew-resize focus:cursor-text',
                // Reserves the room the marker is drawn over.
                suffix && 'pr-4',
                className,
            )}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerCancel}
        />
    );

    // Only a suffix earns the wrapper. A field without one stays the bare input
    // it has always been, so adding this changed no existing call site's markup.
    if (!suffix) return field;

    return (
        <span className={cn('relative inline-flex min-w-0', wrapperClassName)}>
            {field}
            <span className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground">
                {suffix}
            </span>
        </span>
    );
}
