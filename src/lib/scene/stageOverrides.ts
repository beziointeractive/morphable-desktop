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
 * The part of a Konva node this needs: an attribute bag.
 *
 * Duck-typed rather than imported, so the rules below can be exercised without
 * a canvas. A real `Konva.Node` satisfies it.
 */
export interface AttrTarget {
    getAttr(attr: string): unknown;
    setAttr(attr: string, value: unknown): unknown;
}

/** One attribute an export takes over for its duration. */
export interface Override {
    /** Null when the scene has no such node; the entry is then dropped. */
    readonly target: AttrTarget | null;
    readonly attr: string;
    readonly value: unknown;
}

/** What has to be written back, and what was there before. */
export interface RestoreEntry {
    readonly target: AttrTarget;
    readonly attr: string;
    readonly value: unknown;
}

/** The nodes and sizes one export's overrides are built from. */
export interface OverridePlanInput {
    readonly stage: AttrTarget;
    readonly layer: AttrTarget;
    readonly sceneContent: AttrTarget | null;
    readonly backdrop: AttrTarget | null;
    readonly logicalWidth: number;
    readonly logicalHeight: number;
    /** Null means a transparent export: the backdrop must not draw at all. */
    readonly backgroundColor: string | null;
}

/**
 * Every attribute the export takes over, named once.
 *
 * One list, read by all three of capture, apply and restore — because it was
 * three hand-written lists that nothing linked, and they had already parted
 * company twice. The scene's backdrop was set once at the start and never
 * re-asserted, so changing the project background mid-export silently replaced
 * the export dialog's colour from that frame on; and a restore once carried an
 * entry the capture had stopped producing.
 *
 * Re-asserting every frame is deliberate and nearly free: Konva ignores a write
 * that changes nothing, and the editor window is fully live throughout an
 * export — the loop yields on its own progress emit — so a wheel-scroll, a
 * resize, or anything else that rewrites this state lands in the finished file
 * otherwise.
 */
export function overridePlan(input: OverridePlanInput): Override[] {
    const plan: Override[] = [
        // The stage transform is baked into the captured pixels, so the capture
        // has to happen from an untransformed stage whatever the user is
        // looking at.
        { target: input.stage, attr: 'scaleX', value: 1 },
        { target: input.stage, attr: 'scaleY', value: 1 },
        { target: input.stage, attr: 'x', value: 0 },
        { target: input.stage, attr: 'y', value: 0 },

        // A scene sits wherever the user parked it on the workspace, but the
        // frame is taken from the layer's origin — so without moving it back
        // the video would show whatever happened to be there, usually nothing.
        { target: input.sceneContent, attr: 'x', value: 0 },
        { target: input.sceneContent, attr: 'y', value: 0 },

        { target: input.layer, attr: 'clipX', value: 0 },
        { target: input.layer, attr: 'clipY', value: 0 },
        { target: input.layer, attr: 'clipWidth', value: input.logicalWidth },
        { target: input.layer, attr: 'clipHeight', value: input.logicalHeight },
    ];

    // The export's own background is drawn under the layer and the scene
    // carries an opaque backdrop across the whole canvas, so the dialog's
    // colour is painted and then immediately covered. The backdrop is the one
    // that shows, so it is the one to repaint — and for a transparent export it
    // must not draw at all rather than draw something.
    if (input.backgroundColor !== null) {
        plan.push({ target: input.backdrop, attr: 'fill', value: input.backgroundColor });
    } else {
        plan.push({ target: input.backdrop, attr: 'visible', value: false });
    }

    return plan.filter(entry => entry.target !== null);
}

/** Reads what is there now, so it can be put back exactly. */
export function captureOverrides(plan: readonly Override[]): RestoreEntry[] {
    return plan
        .filter((entry): entry is Override & { target: AttrTarget } => entry.target !== null)
        .map(entry => ({
            target: entry.target,
            attr: entry.attr,
            value: entry.target.getAttr(entry.attr),
        }));
}

/** Asserts the plan. Safe on any frame, and meant to be run on every one. */
export function applyOverrides(plan: readonly Override[]): void {
    for (const entry of plan) {
        entry.target?.setAttr(entry.attr, entry.value);
    }
}

/**
 * Writes back exactly what `captureOverrides` read, and nothing else.
 *
 * Including an attribute whose value was `undefined`, which is what Konva
 * answers for one that was never set. Skipping those left the export's own
 * background colour painted on the user's scene permanently, because the
 * backdrop's fill had never been assigned before the export assigned it.
 */
export function restoreOverrides(entries: readonly RestoreEntry[]): void {
    for (const entry of entries) {
        entry.target.setAttr(entry.attr, entry.value);
    }
}
