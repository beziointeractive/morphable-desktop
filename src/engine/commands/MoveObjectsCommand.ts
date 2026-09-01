/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { Command } from '../Command';
import type { PositionSnapshot, TransformOp } from '../Types';
import { useRuntimeStore } from '../../stores/runtimeStore';
import { playheadTime, refreshAfterEdit } from './refreshEditor';

export interface ObjectTransform {
    objectId: string;
    ops: TransformOp[];
}

/** A move, in the form the command takes. */
export function moveOps(dx: number, dy: number): TransformOp[] {
    return [{ key: 'x', delta: dx }, { key: 'y', delta: dy }];
}

/**
 * Moves objects by a displacement, carrying their animations with them.
 *
 * A displacement rather than a destination, because where an object is drawn
 * and where it is authored are not the same thing while an animation is
 * running. Handing the runtime a destination read off the canvas would write a
 * frame of animation into the document; handing it a distance cannot.
 *
 * Undo restores the exact values the move overwrote rather than translating
 * back by the same distance — `(x + d) - d` is not reliably `x` in binary
 * floating point, and a position that drifts a fraction on every undo is a
 * fault that only shows up after a long editing session.
 */
export class MoveObjectsCommand implements Command {
    readonly description: string;
    private snapshots: PositionSnapshot[] = [];

    constructor(private moves: ObjectTransform[], label = 'Move') {
        this.description = moves.length === 1
            ? `${label} ${moves[0].objectId.slice(0, 8)}`
            : `${label} ${moves.length} objects`;
    }

    execute(): void {
        const { runtime } = useRuntimeStore.getState();
        if (!runtime) return;

        const now = playheadTime();
        this.snapshots = this.moves
            .map(move => runtime.transformObject(move.objectId, move.ops, now))
            .filter((snapshot): snapshot is PositionSnapshot => snapshot !== null);

        refreshAfterEdit();
    }

    undo(): void {
        const { runtime } = useRuntimeStore.getState();
        if (!runtime) return;

        const now = playheadTime();
        // Reverse order, so objects that were moved as one selection are put
        // back in the order they were taken.
        [...this.snapshots].reverse().forEach(snapshot => runtime.restorePosition(snapshot, now));
        refreshAfterEdit();
    }
}



