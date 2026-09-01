/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import Konva from 'konva';
import { HitCanvas } from 'konva/lib/Canvas';
import type { BlendMode } from '@/engine/Types';

declare module 'konva/lib/Shape' {
  interface Shape {
    /** Konva's private client-rect cache; deleting it forces a geometry recompute. */
    _selfRect?: { x: number; y: number; width: number; height: number };
    /** Konva's private per-class draw routine, needed to invoke base-class rendering from a custom sceneFunc. */
    _sceneFunc?(context: Konva.Context): void;
  }
}

declare module 'konva/lib/shapes/Text' {
  interface Text {
    /** Konva's private line-breaking/measuring pass; normally only run when a font attr changes. */
    _setTextData(): void;
  }
}

/**
 * Restricts dragging to the primary button.
 *
 * Konva ships `dragButtons: [0, 1]` (Global.js), so the **middle** button starts
 * a drag on any draggable node — and middle-drag is this editor's pan gesture.
 * Panning with the pointer over an object therefore moved the object as well as
 * the canvas, and the move was committed on release like any other drag.
 *
 * Set globally rather than guarded per handler: the check happens inside
 * Konva's own `mousedown` listener (`Node._listenDrag`), before any handler of
 * ours runs, so there is no other place that can stop the drag from starting.
 * It is read at gesture time, not at node creation, so calling this once at
 * start-up is enough however many nodes exist.
 */
export function restrictDragToPrimaryButton(): void {
    Konva.dragButtons = [PRIMARY_MOUSE_BUTTON];
}

/** The left button, as `MouseEvent.button` numbers it. */
const PRIMARY_MOUSE_BUTTON = 0;

/**
 * Whether a dragstart on this node is the transformer's echo of another drag.
 *
 * Konva's Transformer proxies a drag across everything attached to it: the
 * moment one attached node moves, `Transformer._proxyDrag` calls `startDrag()`
 * on every other, and each of those then fires a complete
 * dragstart/dragmove/dragend sequence of its own — indistinguishable, from
 * inside a handler, from the user grabbing that node. The editor already moves
 * the rest of a multi-selection itself and commits the gesture once, from the
 * node the user grabbed, so a member that answered its echoed dragend as if it
 * were the grab committed the whole displacement again on top of the first
 * commit: a two-object selection landed twice as far as it was dropped, in the
 * drag's own direction.
 *
 * The grab is recognisable without reaching into Konva's drag internals: it is
 * the drag that begins while nothing else is dragging. An echo is started from
 * inside the grabbed node's first dragmove, when that node is already mid-drag —
 * so a co-selected node already dragging means this start is not the user's.
 */
export function isEchoedDrag(
    node: Konva.Node,
    ownId: string,
    selectedIds: readonly string[],
): boolean {
    const stage = node.getStage();
    if (!stage) return false;
    return selectedIds.some(id =>
        id !== ownId && stage.findOne(`#${id}`)?.isDragging() === true);
}

/**
 * Whether this draw is producing the hit region rather than the picture.
 *
 * Konva replays a shape's own scene function onto the layer's hit canvas
 * whenever the shape declares no `hitFunc` (`Shape.drawHit`), and matches hit
 * colours **exactly**: the colorKey has to land at full alpha in its own flat
 * colour or the shape is simply not there to a click.
 *
 * Everything that softens or samples has to stand down on this pass. A blur
 * feathers the colorKey below alpha 255 and spreads it into its neighbours; a
 * backdrop blur paints scene pixels into the region outright. Either way the
 * object draws perfectly and cannot be selected — which is what an object with
 * blur turned on did.
 */
export function isHitContext(ctx: Konva.Context): boolean {
    return ctx.canvas instanceof HitCanvas;
}

/** The browser 2D context behind a Konva.Context wrapper. */
export function getNativeContext(ctx: Konva.Context): CanvasRenderingContext2D {
  return ctx._context;
}

/**
 * Drops Konva's cached self-rect so the next layout pass re-measures the shape.
 * Needed after mutating path data in ways Konva doesn't watch.
 */
export function invalidateSelfRect(shape: Konva.Shape): void {
  delete shape._selfRect;
}

/**
 * Re-runs a text node's measurement against the fonts currently available.
 * Konva only re-measures when a font attribute changes, so a node that was
 * first laid out against a fallback face keeps those metrics forever once the
 * real webfont arrives. Safe to call on any shape; non-text nodes just get
 * their self-rect dropped.
 *
 * **Shallow by design, and a container is skipped whole — children included.**
 * The hot caller re-measures on every runtime update, which is every frame of a
 * property drag, and recursing there would re-run Konva's line breaking over a
 * whole subtree on each one. That cost is exactly what an earlier pass removed.
 * Somewhere that needs a group's text re-measured has to walk it itself, and
 * `TransformControls` does, on the font-load path where it happens once.
 */
export function remeasureText(node: Konva.Node): void {
  if (node instanceof Konva.Text) {
    node._setTextData();
  }
  if (node instanceof Konva.Shape) invalidateSelfRect(node);
}

/** Invokes a Konva class's stock sceneFunc from inside a custom override. */
export function callBaseSceneFunc(
  base: typeof Konva.Path | typeof Konva.Text,
  shape: Konva.Shape,
  ctx: Konva.Context,
): void {
  base.prototype._sceneFunc?.call(shape, ctx);
}

/** Maps the appearance panel's blend mode to a canvas composite operation ('normal' → default). */
export function toCompositeOperation(blendMode: BlendMode | undefined): GlobalCompositeOperation {
  return blendMode && blendMode !== 'normal' ? blendMode : 'source-over';
}
