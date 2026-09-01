/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */

/**
 * Which thing Copy, Paste, Duplicate and Delete act on.
 *
 * The same four commands mean different things depending on where the user is
 * working: on the canvas they move objects, on a timeline clip they move one
 * animation. Rather than let each panel bind its own copy of the shortcuts —
 * which is how two handlers end up fighting over one key — the panels report
 * where the user is and this decides what the command means.
 */

/** The kinds of thing an edit command can act on. */
export const EDIT_SCOPES = ['objects', 'animations'] as const;
export type EditScope = typeof EDIT_SCOPES[number];

/** The surfaces a user can be working in. */
export const EDIT_CONTEXTS = ['canvas', 'scene', 'timeline', 'animations'] as const;
export type EditContext = typeof EDIT_CONTEXTS[number];

/**
 * What each surface acts on, most specific first.
 *
 * This table is the whole of the policy, so retargeting a panel or teaching a
 * new one to prefer animations is an edit here rather than a change to the
 * router. A surface always falls back to the last scope in its list, which is
 * why every list ends in something that is always meaningful.
 */
export const EDIT_CONTEXT_PRIORITY: Record<EditContext, readonly EditScope[]> = {
    canvas: ['objects'],
    scene: ['objects'],
    timeline: ['animations', 'objects'],
    animations: ['animations', 'objects'],
};

/** Where the user is, and what is available there. */
export interface EditFocus {
    context: EditContext;
    /** Whether any scene object is selected. */
    hasObjects: boolean;
    /** Whether one animation is focused — a timeline clip, or an animation card. */
    hasAnimation: boolean;
}

function scopeHasTarget(scope: EditScope, focus: EditFocus): boolean {
    return scope === 'objects' ? focus.hasObjects : focus.hasAnimation;
}

/**
 * What an edit command means right now.
 *
 * Falls back to the surface's last preference when nothing is available, rather
 * than returning nothing: the caller still has to decide whether to claim the
 * key, and "objects, but there are none" is a more useful answer than "no idea"
 * — it lets the browser keep its own Ctrl+C over a text selection.
 */
export function resolveEditScope(focus: EditFocus): EditScope {
    const priority = EDIT_CONTEXT_PRIORITY[focus.context];
    return priority.find(scope => scopeHasTarget(scope, focus)) ?? priority[priority.length - 1];
}

/**
 * Whether a key event landed in something the user is typing into.
 *
 * Duck-typed rather than an `instanceof` chain so it can be reasoned about
 * without a DOM — and so it catches an element from an iframe or another realm,
 * where `instanceof HTMLInputElement` is quietly false.
 */
export function isTextEntryTarget(target: EventTarget | null | undefined): boolean {
    if (!target || typeof target !== 'object') return false;
    const element = target as { tagName?: unknown; isContentEditable?: unknown };
    if (element.isContentEditable === true) return true;
    if (typeof element.tagName !== 'string') return false;
    const tag = element.tagName.toUpperCase();
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}
