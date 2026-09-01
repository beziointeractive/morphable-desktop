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
import type { Point } from '@/engine/Types';
import { getNativeContext, isHitContext } from '../interaction/konvaHelpers';
import { isSmearVisible, streakAlphas } from './motionBlur';

/**
 * Whole-object motion blur, drawn inside the object's own scene function.
 *
 * The text renderer smears a glyph by drawing it several times along its
 * velocity, each copy fainter than the last; this does the same thing one level
 * up, for an object being carried by a move animation. Copies rather than a
 * filter because a filter is a uniform blur — it spreads a shape in every
 * direction equally, which reads as being out of focus and not as travelling.
 *
 * Inside the scene function rather than as extra nodes: an object's appearance
 * is whatever its scene function draws, so a streak drawn here is automatically
 * the object's own fill, gradient, stroke, corner radius, blur and clip, in the
 * editor and in an export alike. Nothing above has to know it happened.
 */

/**
 * Node attribute the frame's smear arrives on.
 *
 * An attribute rather than a React prop for the reason the text animations use
 * one: React does not re-render during playback, scrubbing or export, and the
 * sync manager writes straight to the node on every tick.
 */
export const MOTION_SMEAR_ATTR = '_motionSmear';

/** Which copy of a smeared object a scene function is being asked to draw. */
export const DRAW_PASSES = ['head', 'ghost'] as const;

export type DrawPass = typeof DRAW_PASSES[number];

/**
 * An object's own drawing, told which copy it is painting.
 *
 * The pass matters to the two things a copy must not repeat: a backdrop blur,
 * which samples and re-blurs everything behind the object and costs the same
 * again per copy, and a shadow the object draws by hand, which would stack one
 * per copy into a smudge instead of a shadow.
 */
export type ObjectDrawFunc = (
  ctx: Konva.Context,
  shape: Konva.Shape,
  pass: DrawPass,
) => void;

/** Fully transparent — what a ghost casts instead of the node's own shadow. */
const NO_SHADOW = 'rgba(0,0,0,0)';

/** A streak this frame calls for, ready to draw. */
interface Streak {
  /** Displacement from the head to the tail, in the node's own coordinates. */
  local: Point;
  /** Its length where the object lives, which is what the copies are spaced along. */
  length: number;
}

/** A transform's linear part — its scale, rotation and skew, but not its position. */
function linearApply(transform: Konva.Transform, vector: Point): Point {
  const origin = transform.point({ x: 0, y: 0 });
  const tip = transform.point(vector);
  return { x: tip.x - origin.x, y: tip.y - origin.y };
}

/**
 * Every smear standing on this shape, summed, in the space its position is
 * quoted in.
 *
 * The walk up the ancestors is what makes a move on a *group* blur the things
 * inside it. A group is a container and has no drawing of its own, so there is
 * nothing there to smear; each member draws its own streak instead, and the
 * three of them travelling together read as one blurred group.
 *
 * Each smear is quoted in the space of the node it sits on — the space that
 * node's position is authored in — so an ancestor's has to be carried down
 * through the transforms in between. In the ordinary case, an object smeared by
 * its own move, that conversion is the identity and none of this runs.
 */
function totalSmear(shape: Konva.Shape): Point | null {
  const home = shape.getParent();
  let total: Point | null = null;
  let intoHome: Konva.Transform | null = null;

  for (let node: Konva.Node | null = shape; node; node = node.getParent()) {
    const smear = node.getAttr(MOTION_SMEAR_ATTR) as Point | undefined;
    const owner = node.getParent();
    if (!smear || !owner) continue;

    let carried = smear;
    if (owner !== home) {
      intoHome ??= home?.getAbsoluteTransform().copy().invert() ?? null;
      const absolute = linearApply(owner.getAbsoluteTransform(), smear);
      carried = intoHome ? linearApply(intoHome, absolute) : absolute;
    }
    total = total ? { x: total.x + carried.x, y: total.y + carried.y } : carried;
  }

  return total;
}

/**
 * The streak to draw, or null where there is none.
 *
 * A scene function draws with the node's own transform already applied, so the
 * smear has to be taken back out of it. Undoing only the linear part is what
 * keeps a streak pointing the way the object is travelling instead of swinging
 * round with the object's own angle.
 *
 * The length is measured before that, on the smear itself: the copies are
 * spaced along the streak as it is seen, where the local vector is that divided
 * by the object's own scale. Counting copies from the local one would comb a
 * scaled-up object's trail apart and pile a scaled-down one's together.
 */
function streakOf(shape: Konva.Shape): Streak | null {
  const smear = totalSmear(shape);
  if (!isSmearVisible(smear)) return null;

  const local = linearApply(shape.getTransform().copy().invert(), smear);
  // A node scaled to nothing has no invertible transform, and the streak would
  // come back as NaN and blank the object out entirely.
  if (!Number.isFinite(local.x) || !Number.isFinite(local.y)) return null;

  return { local, length: Math.hypot(smear.x, smear.y) };
}

/**
 * Draws the trailing copies and returns the opacity the crisp head takes.
 *
 * The head is drawn last and left in place by the caller, so the object sits at
 * the leading end of its own streak — the copies are where it has been.
 */
function drawGhosts(
  ctx: Konva.Context,
  shape: Konva.Shape,
  draw: ObjectDrawFunc,
  local: Point,
  alphas: number[],
): number {
  const native = getNativeContext(ctx);
  const taps = alphas.length - 1;

  for (let tap = 1; tap <= taps; tap += 1) {
    const along = tap / taps;
    ctx.save();
    // Each copy would otherwise cast the node's shadow, stacking one per tap.
    ctx.setAttr('shadowColor', NO_SHADOW);
    ctx.translate(-local.x * along, -local.y * along);
    native.globalAlpha = alphas[tap];
    draw(ctx, shape, 'ghost');
    ctx.restore();
  }

  return alphas[0];
}

/**
 * Wraps an object's scene function so it smears when the frame says to.
 *
 * A scene function whose object is not being smeared pays one attribute read
 * per ancestor and is then called exactly as before, which is every object on
 * almost every frame.
 */
export function withMotionStreak(
  draw: ObjectDrawFunc,
): (ctx: Konva.Context, shape: Konva.Shape) => void {
  return (ctx, shape) => {
    // Konva runs the scene function again against the hit canvas for any shape
    // without a hit function of its own. Hit colours are matched exactly, so a
    // faded copy is not a smaller hit region — it is a wrong colour — and the
    // trail would make the object clickable everywhere it had just been.
    const streak = isHitContext(ctx) ? null : streakOf(shape);

    if (streak) {
      const native = getNativeContext(ctx);
      // The alpha is read from the context, never assigned: Konva has already
      // put the node's absolute opacity there, and the streak composites back
      // to exactly it.
      const alphas = streakAlphas(streak.length, native.globalAlpha);
      native.globalAlpha = drawGhosts(ctx, shape, draw, streak.local, alphas);
    }

    draw(ctx, shape, 'head');
  };
}
