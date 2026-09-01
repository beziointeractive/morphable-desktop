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
import { createEscapeStack, type EscapePriority } from '@/lib/interaction/escapeStack';
import { isTextEntryTarget } from '@/lib/interaction/editRouting';

/**
 * One stack for the window, so the order in `escapeStack.ts` is the order that
 * actually happens. Module scope rather than a provider because there is
 * nothing to configure and every surface that claims the key is inside the same
 * window; a provider would only add a way to forget to mount it.
 */
const stack = createEscapeStack();

let listening = false;

function onKeyDown(event: KeyboardEvent): void {
    if (event.key !== 'Escape') return;

    // A focused field keeps its own Escape. That one genuinely is settled by
    // `stopPropagation`, because a field's handler runs at the React root —
    // a real node below `window` — so a field that stops the event never
    // reaches here at all. The check is for the fields that do not: the key
    // still belongs to the box the caret is in.
    if (isTextEntryTarget(event.target)) return;

    stack.dispatch();
}

function attach(): void {
    if (listening) return;
    listening = true;
    window.addEventListener('keydown', onKeyDown);
}

function detachIfIdle(): void {
    if (!listening || stack.size > 0) return;
    listening = false;
    window.removeEventListener('keydown', onKeyDown);
}

/**
 * Claims Escape at one priority, for as long as the component is mounted.
 *
 * `handle` is asked on every Escape and answers whether it had anything to back
 * out of — a drag handler with no drag in flight says no, and the next priority
 * down is asked. So the claim is registered once at mount rather than being
 * added and removed around each gesture, which is what made the old ordering
 * depend on when effects happened to re-run.
 *
 * The callback is latched in a ref rather than passed as a dependency because
 * these surfaces re-render on every pointer move — a registration keyed on the
 * closure's identity would unregister itself in the middle of the drag it
 * exists to cancel.
 */
export function useEscapeClaim(priority: EscapePriority, handle: () => boolean): void {
    const latest = useRef(handle);
    useEffect(() => {
        latest.current = handle;
    });

    useEffect(() => {
        const release = stack.register(priority, () => latest.current());
        attach();
        return () => {
            release();
            detachIfIdle();
        };
    }, [priority]);
}
