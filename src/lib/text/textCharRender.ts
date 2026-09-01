/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type Konva from 'konva';
import { stringToArray, type CharRenderProps } from 'konva/lib/shapes/Text';
import type { ActiveTextAnimation, TextAnimResolution } from '@/engine/Types';
import { getNativeContext } from '../interaction/konvaHelpers';
import { MOTION_BLUR_MIN_PX, streakAlphas } from '../animation/motionBlur';
import {
  DEGREES_TO_RADIANS,
  GLYPH_VERTICAL_CENTRE_RATIO,
} from './textAnimConstants';
import {
  IDENTITY_UNIT_TRANSFORM,
  composeUnitTransforms,
  unitTransform,
  type UnitShadow,
  type UnitTransform,
} from './textAnimTransform';
import { buildUnitMap, type UnitMap } from './textAnimUnits';
import { mixColors, parseColor } from '../core/colorFormat';

/** Fully transparent — the shadow a node that carries none settles onto. */
const NO_SHADOW = 'rgba(0,0,0,0)';

/**
 * The parts of a text node this reaches past the public API for.
 *
 * `_fillFunc` is where Konva paints one glyph, and overriding it on the instance
 * is the only place a per-glyph colour can go: `Context._fillColor` re-reads
 * `shape.fill()` and assigns `fillStyle` itself, between this module's render
 * hook and the glyph, so anything the hook put there is overwritten. The two
 * shadow getters are declared `any` upstream and are narrowed here to what they
 * actually return.
 */
type GlyphNode = Konva.Text & {
  _fillFunc(context: Konva.Context): void;
  hasShadow(): boolean;
  getShadowRGBA(): string | undefined;
};

/** Per-node drawing state the render hook and the glyph painter share. */
interface GlyphPaint {
  /** The colour the next glyph is painted with, cleared as it is consumed. */
  tint: string | null;
  /** The node's scale in device pixels, refreshed once per draw. */
  scaleX: number;
  scaleY: number;
}

/**
 * Per-glyph text animation, drawn through Konva's own `charRenderFunc` hook.
 *
 * Konva calls the hook once per grapheme, between a `save()` and the
 * `fillStrokeShape` that paints that glyph, and advances the pen independently
 * of anything the hook does. So a callback can move, scale, dim and smear each
 * glyph while Konva keeps doing all the layout, fill, gradient and stroke work —
 * no second node, no hand-rolled text layout, and it draws identically in the
 * editor and in an export because it all happens inside the draw call.
 *
 * The frame's animations arrive on a node attribute rather than through React,
 * because React does not re-render during playback, scrubbing or export.
 */
export const TEXT_ANIM_ATTR = '_textAnim';

export const EMPTY_TEXT_ANIMATIONS: readonly ActiveTextAnimation[] = Object.freeze([]);

/**
 * Puts one unit's drop shadow on the context, blended toward the node's own.
 *
 * Konva saves and restores around every glyph, so what is set here lasts exactly
 * this one. Blur and the offsets are pre-multiplied by the node's device scale
 * the same way `Context._applyShadow` does: a canvas shadow offset is measured
 * in device space and ignores the current transform, so one left in object units
 * is wrong at every zoom and at every export pixel ratio.
 */
function applyUnitShadow(
  context: Konva.Context,
  shape: GlyphNode,
  shadow: UnitShadow,
  paint: GlyphPaint,
): void {
  const own = shape.hasShadow();
  const settled = own ? shape.getShadowRGBA() ?? NO_SHADOW : NO_SHADOW;
  const toward = (value: number, rest: number) => rest + (value - rest) * shadow.mix;

  context.setAttr('shadowColor', mixColors(settled, shadow.color, shadow.mix));
  context.setAttr(
    'shadowBlur',
    toward(shadow.blur, own ? shape.shadowBlur() : 0)
      * Math.min(Math.abs(paint.scaleX), Math.abs(paint.scaleY)),
  );
  context.setAttr(
    'shadowOffsetX',
    toward(shadow.offsetX, own ? shape.shadowOffsetX() : 0) * paint.scaleX,
  );
  context.setAttr(
    'shadowOffsetY',
    toward(shadow.offsetY, own ? shape.shadowOffsetY() : 0) * paint.scaleY,
  );
}

/** Where a glyph pivots: its own optical centre. */
interface GlyphPivot {
  x: number;
  y: number;
}

/**
 * Puts one glyph in its pose, optionally displaced by a further offset.
 *
 * `T(pivot + d + extra) · R · S · T(-pivot)`: rotate and scale about the glyph's
 * own centre, then translate in unrotated, unscaled parent space. Folding the
 * offset inside the scale instead makes a glyph at 0.4 scale travel 40% of the
 * distance — invisible on the kinds that do not scale, and only visible on the
 * ones that do.
 *
 * `extra` is the motion-blur displacement, applied outside the rotation for the
 * same reason: a streak follows the direction the glyph is actually moving, not
 * the glyph's own axes.
 */
function applyPose(
  context: Konva.Context,
  pivot: GlyphPivot,
  transform: UnitTransform,
  extraX = 0,
  extraY = 0,
): void {
  context.translate(pivot.x + transform.dx + extraX, pivot.y + transform.dy + extraY);
  if (transform.rotation !== 0) context.rotate(transform.rotation * DEGREES_TO_RADIANS);
  context.scale(transform.scaleX, transform.scaleY);
  context.translate(-pivot.x, -pivot.y);
}

/**
 * Smears a moving glyph along its direction of travel.
 *
 * Returns the alpha the crisp head should then be drawn at, which the caller
 * leaves on the context for Konva to pick up.
 */
function drawMotionStreak(
  charProps: CharRenderProps,
  shape: Konva.Text,
  pivot: GlyphPivot,
  transform: UnitTransform,
  baseAlpha: number,
  paint: GlyphPaint,
): number {
  const { context } = charProps;
  const native = getNativeContext(context);
  const alphas = streakAlphas(Math.hypot(transform.smearX, transform.smearY), baseAlpha);
  const taps = alphas.length - 1;
  // The painter clears the tint as it uses it, so every copy — and the crisp
  // head Konva draws once this returns — has to arm it again.
  const tint = paint.tint;

  for (let tap = 1; tap <= taps; tap += 1) {
    const along = tap / taps;
    context.save();
    // Each copy would otherwise cast the node's shadow, stacking one per tap.
    context.setAttr('shadowColor', 'rgba(0,0,0,0)');
    // Each ghost carries the glyph's whole pose and is then displaced along the
    // streak. Drawing them inside an already-posed context instead let the
    // glyph's own scale shrink the smear and its rotation swing the trail round
    // with it.
    applyPose(context, pivot, transform, -transform.smearX * along, -transform.smearY * along);
    native.globalAlpha = alphas[tap];
    paint.tint = tint;
    // `_partialText` and its coordinates were set by Konva before this hook ran,
    // so every extra pass draws the same glyph under one more translate.
    context.fillStrokeShape(shape);
    context.restore();
  }

  paint.tint = tint;
  return alphas[0];
}

/** Positions, scales, turns and dims one glyph for the frame being drawn. */
function applyUnitTransform(
  charProps: CharRenderProps,
  shape: GlyphNode,
  transform: UnitTransform,
  paint: GlyphPaint,
): void {
  const { context } = charProps;
  const pivot: GlyphPivot = {
    x: charProps.x + charProps.width / 2,
    // Konva draws on the alphabetic baseline, so a glyph turned or scaled about
    // the y it is handed pivots at its feet and appears to sink as it grows.
    y: charProps.y - shape.fontSize() * GLYPH_VERTICAL_CENTRE_RATIO,
  };

  const native = getNativeContext(context);
  // Multiplied, never assigned: Konva already put the node's absolute opacity
  // here before the scene func ran.
  const headAlpha = native.globalAlpha * transform.alpha;

  // Before the streak, so that each ghost's own save and restore comes back to
  // this glyph's shadow rather than to the node's.
  if (transform.shadow) applyUnitShadow(context, shape, transform.shadow, paint);

  // The streak first, each ghost fully posed and restored, then the head pose is
  // left standing for Konva to draw the crisp glyph into.
  native.globalAlpha = Math.hypot(transform.smearX, transform.smearY) >= MOTION_BLUR_MIN_PX
    ? drawMotionStreak(charProps, shape, pivot, transform, headAlpha, paint)
    : headAlpha;

  applyPose(context, pivot, transform);
}

/**
 * A per-glyph renderer bound to one text node.
 *
 * The memo is closure state on a function the node owns, so it dies with the
 * node — there is no registry to unregister from and nothing to leak. Per-draw
 * work is hoisted behind the first grapheme of each draw, because anything
 * proportional to the text length inside the callback would be quadratic.
 */
export function createCharRenderFunc(shape: Konva.Text): (props: CharRenderProps) => void {
  let layoutKey = '';
  let lines: string[][] = [];
  let unitMaps = new Map<TextAnimResolution, UnitMap>();
  let frame: readonly ActiveTextAnimation[] = EMPTY_TEXT_ANIMATIONS;
  const paint: GlyphPaint = { tint: null, scaleX: 1, scaleY: 1 };

  installGlyphPainter(shape as GlyphNode, paint);

  const beginDraw = (context: Konva.Context): void => {
    frame = (shape.getAttr(TEXT_ANIM_ATTR) as ActiveTextAnimation[] | undefined)
      ?? EMPTY_TEXT_ANIMATIONS;

    // Per draw rather than per glyph: reading it is a walk up the ancestor
    // chain, and it changes with the zoom and with an export's pixel ratio,
    // neither of which moves between two glyphs of one draw.
    const scale = shape.getAbsoluteScale();
    const ratio = context.canvas.getPixelRatio();
    paint.scaleX = scale.x * ratio;
    paint.scaleY = scale.y * ratio;

    // The wrapped lines change exactly when the text, the font, the width or the
    // wrap mode does, which is exactly when the unit mapping goes stale.
    // Joined on a character text cannot contain: with a space, ["a b", "c"]
    // and ["a", "b c"] would key alike and a re-wrap would go unnoticed.
    const key = shape.textArr.map(entry => entry.text).join('\u0000');
    if (key === layoutKey) return;
    layoutKey = key;
    lines = shape.textArr.map(entry => stringToArray(entry.text));
    unitMaps = new Map();
  };

  const mapFor = (resolution: TextAnimResolution): UnitMap => {
    const cached = unitMaps.get(resolution);
    if (cached) return cached;
    const built = buildUnitMap(lines, resolution);
    unitMaps.set(resolution, built);
    return built;
  };

  return (charProps: CharRenderProps): void => {
    if (charProps.index === 0) beginDraw(charProps.context);
    // Cleared even where there is nothing to draw: a tint left armed from the
    // previous draw would paint every glyph of this one.
    paint.tint = null;
    if (frame.length === 0) return;

    const width = shape.width();
    const height = shape.height();
    let transform = IDENTITY_UNIT_TRANSFORM;

    for (const active of frame) {
      const map = mapFor(active.spec.resolution);
      const unit = map.unitOfChar[charProps.lineIndex]?.[charProps.column] ?? 0;
      transform = composeUnitTransforms(
        transform,
        unitTransform(active, unit, map.unitCount, width, height),
      );
    }

    paint.tint = resolveTint(shape, transform);
    applyUnitTransform(charProps, shape as GlyphNode, transform, paint);
  };
}

/**
 * The colour this glyph is painted, or null to leave the node's fill alone.
 *
 * Null for a node whose fill is not a colour — gradient-filled text — because
 * there is nothing for the animation's colour to settle onto, and a tint that
 * could not resolve back to the object's own fill would end the animation on the
 * wrong paint rather than on none.
 */
function resolveTint(shape: Konva.Text, transform: UnitTransform): string | null {
  if (!transform.fill) return null;
  const own = shape.fill();
  if (typeof own !== 'string' || !parseColor(own)) return null;
  return mixColors(own, transform.fill.color, transform.fill.mix);
}

/**
 * Teaches one node to paint a glyph in the colour the render hook chose.
 *
 * The tint is consumed as it is used rather than left standing, so the underline
 * and line-through pass Konva runs after the last glyph — which never reaches
 * the render hook — keeps the node's own fill.
 */
function installGlyphPainter(shape: GlyphNode, paint: GlyphPaint): void {
  const inherited = shape._fillFunc;
  shape._fillFunc = function paintGlyph(this: GlyphNode, context: Konva.Context): void {
    if (paint.tint !== null) {
      context.setAttr('fillStyle', paint.tint);
      paint.tint = null;
    }
    inherited.call(this, context);
  };
}

/**
 * Puts a node back exactly as Konva made it.
 *
 * Deleting the instance property uncovers the prototype's painter, which is what
 * every text node without an animation on it uses.
 */
export function clearCharRenderFunc(node: Konva.Text): void {
  node.charRenderFunc(null);
  node.setAttr(TEXT_ANIM_ATTR, undefined);
  Reflect.deleteProperty(node, '_fillFunc');
}
