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
 * Which animations each kind of object is offered.
 *
 * A module of its own because it is pure and the panel it came from is not:
 * `propertyHelper` reaches `@/lib/tauri` transitively, which touches `window`
 * at import time, so nothing in it could be exercised without a browser. These
 * rules are a run of early returns, and a type listed in one of the blanket
 * arrays silently makes any later rule about it unreachable — which is how
 * colour came to be offered on images — so they are worth pinning.
 */

/**
 * Whether an animation may be offered to a whole selection.
 *
 * Every object, not the first one. The compatibility rule was consulted for the
 * *primary* object only and then the commit looped over the whole selection
 * with no check at all — so selecting a text object, shift-clicking a box and
 * adding a Text Animation gave the box an animation typed `text` with no spec
 * and no target, and choosing Morph with a shape primary wrote `paths` and
 * `pathPoints` onto the box permanently.
 *
 * An empty selection is offered nothing, which is a true statement rather than
 * a special case: there is no object for the animation to be compatible with.
 */
export const isAnimTypeOfferedTo = (animType: string, objectTypes: readonly string[]): boolean =>
  objectTypes.length > 0 && objectTypes.every(type => isAnimTypeCompatible(animType, type));

/**
 * The object types a fill colours.
 *
 * These four are drawn from geometry the renderer owns, so a fill is the only
 * thing that gives them a colour. The media types carry their own pixels and a
 * fill paints over them — which is exactly why `color` is refused as an
 * animation on an image or a video, and the two rules should not be able to
 * disagree about which types those are.
 */
export const PAINTABLE_TYPES: readonly string[] = ['box', 'circle', 'text', 'shape'];

/** Whether a fill is what colours an object of this type. */
export const isPaintableType = (objectType: string): boolean =>
  PAINTABLE_TYPES.includes(objectType);

/**
 * The object types that can have a corner radius.
 *
 * The four drawn as an axis-aligned rectangle. A circle has no corners, a path
 * shape's corners are its own points, and a text box is laid out rather than
 * drawn as a box — so the property means nothing on any of them.
 *
 * Written out five separate times before this, in three panels, the engine's
 * `spawn` and the compatibility rule below. They agreed, which is the only
 * reason nothing was broken; five copies of a membership list agree until
 * someone adds a type.
 */
export const CORNER_RADIUS_TYPES: readonly string[] = ['box', 'image', 'svg', 'video'];

/** Whether an object of this type can have a corner radius. */
export const hasCornerRadius = (objectType: string): boolean =>
  CORNER_RADIUS_TYPES.includes(objectType);

/**
 * Every animation the editor knows how to build.
 *
 * One list. It was written out again inside the panel effect that re-picks a
 * type when the selection changes, and a type missing from one copy is a type
 * that silently cannot be auto-picked.
 */
export const ALL_ANIM_TYPES: readonly string[] = [
  'move', 'direct', 'waypoints', 'bezier', 'text', 'videoFreeze',
  'scale', 'rotate', 'opacity', 'color', 'shadow',
  'visibility', 'resize', 'cornerRadius', 'stroke', 'skew', 'rotate3d', 'volume',
  'morph', 'blur', 'backgroundBlur', 'backdropBlur',
];

/**
 * Animation types that need the object to be in 3D already.
 *
 * A question about the object's *state*, not its type, which is why it is a list
 * of its own rather than another rule inside `isAnimTypeCompatible`. That
 * function answers what a box or an image can ever carry — a fact about the kind
 * of thing — and it is given only the type for exactly that reason. Whether this
 * particular box has its perspective switched on is a different question, asked
 * where the object is in hand.
 *
 * Offering a 3D turn to an object that is not in 3D would stage an animation
 * driving two angles and a distance the renderer clamps away, and nothing on
 * screen would say why nothing moved.
 */
const PERSPECTIVE_ANIM_TYPES: readonly string[] = ['rotate3d'];

/** Whether this animation type needs `perspectiveEnabled` before it does anything. */
export function needsPerspective(animType: string | undefined): boolean {
    return !!animType && PERSPECTIVE_ANIM_TYPES.includes(animType);
}

/**
 * Whether these objects can be given this animation, state included.
 *
 * `isAnimTypeOfferedTo` asks whether the kinds of thing selected accept it;
 * this adds the one question that depends on how they are set up. Every object,
 * not any: an animation is committed to the whole selection, and one member that
 * would not draw it is a member the user would watch do nothing.
 */
export function isAnimTypeAvailableTo(
    animType: string,
    objects: readonly { type: string; props: { perspectiveEnabled?: boolean } }[],
): boolean {
    if (!isAnimTypeOfferedTo(animType, objects.map(o => o.type))) return false;
    if (!needsPerspective(animType)) return true;
    return objects.length > 0 && objects.every(o => o.props.perspectiveEnabled === true);
}

/**
 * Every animation this selection can be given.
 *
 * Empty is a real answer, not an edge case: an audio track accepts only a
 * volume animation and nothing else accepts one at all, so selecting an audio
 * track and a box leaves nothing that could legally apply to both. The panel
 * says so rather than offering a picker with no items in it and a button that
 * does nothing.
 */
export function animTypesOfferedTo(
  animTypes: readonly string[],
  objectTypes: readonly string[],
): string[] {
  return animTypes.filter(animType => isAnimTypeOfferedTo(animType, objectTypes));
}

/** Animation types whose staging form offers an explicit initial value. */
export const STAGEABLE_PROPERTY_ANIM_TYPES: readonly string[] = [
  'scale', 'rotate', 'move', 'opacity', 'color', 'shadow', 'visibility', 'resize',
  'cornerRadius', 'stroke', 'skew', 'rotate3d', 'volume', 'blur', 'backgroundBlur', 'backdropBlur',
];

/**
 * Whether an initial value can be authored for this kind of animation.
 *
 * The list above is not the whole answer, because a move authors its start
 * position only in its Direct form: a waypoints move begins at its first
 * waypoint and a path move begins where the path does, and neither has a field
 * to type a start into. The toggle rendered anyway — a bare +/- labelled
 * "Initial Value" with nothing under it — and pressing it committed
 * `hasCustomFrom: true`, which stops the engine re-deriving that animation's
 * start for the life of the animation. The card that opens afterwards hides its
 * Initial Value block for exactly these forms, so there was no way back.
 *
 * Here rather than in the panel so the toggle and the commit ask one question.
 * They asked two, which is what let a toggle left on for a form that shows it
 * ride along into a form that does not.
 */
export function stagesInitialValue(animType: string, moveSubType: string): boolean {
  if (!STAGEABLE_PROPERTY_ANIM_TYPES.includes(animType)) return false;
  if (animType === 'move') return moveSubType === 'direct';
  return true;
}

/**
 * Whether an animation's stored `hasCustomFrom` means anything.
 *
 * A waypoints, bezier or path-following move has no authored start to hold, so
 * the flag has nothing to describe — but documents carry it, written by a
 * toggle that used to be offered for those forms, and honouring it froze the
 * animation's start for good. Read through this rather than migrated away: the
 * flag is inert where it is meaningless, and a document that never had the
 * problem is not rewritten to say so.
 */
export function honoursCustomFrom(anim: {
  hasCustomFrom?: boolean;
  waypoints?: unknown[];
  bezier?: unknown[];
  objectPath?: unknown;
}): boolean {
  if (!anim.hasCustomFrom) return false;
  if (anim.waypoints && anim.waypoints.length > 0) return false;
  if (anim.bezier && anim.bezier.length > 0) return false;
  return !anim.objectPath;
}

export const isAnimTypeCompatible = (animType: string, objectType: string) => {
  // Compound animations
  if (animType === 'text') return objectType === 'text';
  if (animType === 'videoFreeze') return objectType === 'video';
  if (animType === 'morph') return objectType === 'shape';
  if (['direct', 'waypoints', 'bezier', 'visibility'].includes(animType)) {
    if (objectType === 'audio') return false;
    return true;
  }

  if (objectType === 'audio') {
    return animType === 'volume';
  }

  // `color` is deliberately absent: it has a rule of its own below, and being
  // listed here made that rule unreachable. A colour animation offered on an
  // image or a video commits a fill, which `getFillProps` honours — so it
  // paints over the picture it was supposed to tint.
  if (['scale', 'rotate', 'move', 'opacity', 'shadow', 'visibility', 'resize', 'stroke', 'skew', 'rotate3d', 'blur', 'backdropBlur', 'backgroundBlur'].includes(animType)) {
    if (animType === 'backdropBlur' || animType === 'backgroundBlur') {
      return objectType !== 'video';
    }
    if (animType === 'stroke') {
      return objectType !== 'svg';
    }
    return true;
  }
  if (animType === 'color') {
    return isPaintableType(objectType);
  }
  if (animType === 'cornerRadius') {
    return hasCornerRadius(objectType);
  }
  if (animType === 'volume') {
    return ['audio', 'video'].includes(objectType);
  }
  return false;
};
