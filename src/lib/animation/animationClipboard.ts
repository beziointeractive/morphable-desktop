/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { Animation, AnimationConfig, BezierPoints, PathOrientation, SceneObject } from '@/engine/Types';
import type { SerializedAnimation } from '@/engine/commands/PasteObjectsCommand';
import { APP_VERSION } from '../core/constants';
import { isAnimTypeCompatible } from './animCompatibility';
import { isSaneDuration } from '../project/projectValidation';
import { normaliseObjectPathSpec, normalisePathOrientation } from './objectPathSpec';
import { normaliseTextAnimSpec } from '../text/textAnimSpec';
import { readSystemText, writeSystemText } from '../platform/systemClipboard';

/**
 * Copy and paste of animations, and the one description of what an animation
 * looks like off the timeline.
 *
 * Three places used to spell that out: the object clipboard, the paste command,
 * and now this. They are field whitelists, which the compiler cannot check, and
 * they had already drifted — a copied object silently lost its `anchor` and its
 * animation `type`. `serializeAnimation` and `animationConfigFrom` are the two
 * halves of that round trip, and every caller goes through them.
 *
 * The clipboard is the system's for the reason given in `objectClipboard`: an
 * editor window is its own webview, so an in-process copy could only ever be
 * pasted back into the window it came from.
 */

/** Names the payload as ours, so foreign clipboard text is ignored on paste. */
export const ANIMATION_CLIPBOARD_FORMAT = 'morphable/animations';

/** Bumped only when the envelope shape changes in a way older builds misread. */
export const ANIMATION_CLIPBOARD_VERSION = 1;

interface AnimationEnvelope {
  format: typeof ANIMATION_CLIPBOARD_FORMAT;
  version: number;
  /** Informational: names the build that wrote the copy, for diagnostics. */
  appVersion: string;
  animations: SerializedAnimation[];
}

/** See `objectClipboard`: consulted only when a clipboard *read* fails outright. */
let unreachableClipboardFallback: string | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * An animation the paste path can replay, or null if it cannot.
 *
 * Only the fields needed unconditionally are checked; the optional ones ride
 * along verbatim, since a missing easing or bezier is already a case the engine
 * handles and a wrong one cannot be told from a right one here.
 */
export function parseSerializedAnimation(value: unknown): SerializedAnimation | null {
  if (!isRecord(value)) return null;
  if (!isRecord(value.from) || !isRecord(value.to)) return null;
  // The document's own rule, not a second one: `typeof === 'number'` admitted
  // NaN, Infinity and a negative delay, and a paste then wrote a project that
  // this application's reader refuses to open.
  if (!isSaneDuration(value.delay) || !isSaneDuration(value.duration)) return null;
  return value as unknown as SerializedAnimation;
}

/**
 * An animation in the form that survives a copy.
 *
 * A whitelist rather than a spread because an `Animation` also carries live
 * runtime bookkeeping — its resolved easing function, its clock, its `done`
 * flag — none of which means anything once detached from the object it was
 * running on.
 */
export function serializeAnimation(anim: Animation): SerializedAnimation {
  return {
    from: { ...anim.from },
    to: { ...anim.to },
    delay: anim.delay,
    duration: anim.duration,
    easingName: anim.easingName,
    customEasing: anim.customEasing,
    bezier: anim.bezier ? anim.bezier.map(p => ({ ...p })) as BezierPoints : undefined,
    waypoints: anim.waypoints ? anim.waypoints.map(p => ({ ...p })) : undefined,
    pathRef: anim.pathRef,
    // `type` rides along because the video freeze is keyed off it; a whitelist
    // that drops it pastes a video with its freeze gone.
    type: anim.type,
    name: anim.name,
    lane: anim.lane,
    anchor: anim.anchor,
    hasCustomFrom: anim.hasCustomFrom,
    objectPath: anim.objectPath ? { ...anim.objectPath } : undefined,
    orientation: anim.orientation,
    motionBlur: anim.motionBlur,
    motionBlurIntensity: anim.motionBlurIntensity,
    textAnim: anim.textAnim ? { ...anim.textAnim } : undefined,
  };
}

/**
 * The orientation a stored animation asked for, wherever it was written.
 *
 * Orientation used to sit inside the object-path spec, before the other three
 * movement types could use it. A payload written then carries it only there, so
 * it is lifted rather than lost. Absent stays absent: that is what means
 * `global`, and stamping every pasted animation with one would be a change.
 */
function liftedOrientation(stored: SerializedAnimation): PathOrientation | undefined {
    const legacy = (stored.objectPath as { orientation?: unknown } | undefined)?.orientation;
    const raw = stored.orientation ?? legacy;
    return raw === undefined ? undefined : normalisePathOrientation(raw);
}

/**
 * The animations on the clipboard that this object can actually take.
 *
 * The paste path consulted nothing: copying a colour animation off a box and
 * pasting it onto an image gave the image an animation naming `color` and
 * `colorEnabled`, and a media object's fill switches on the moment it has an
 * explicit colour — so the animation painted a solid rectangle over the
 * picture. That is verbatim the failure the compatibility rule was written to
 * prevent, reached by the one route that never asked it.
 *
 * An animation carrying no type is let through rather than refused. A payload
 * written by an older build may not name one, and a paste that silently drops
 * everything is worse than a paste that lands something the user can undo.
 */
export function pasteableOnto(
    objectType: string,
    stored: readonly SerializedAnimation[],
): SerializedAnimation[] {
    return stored.filter(anim => anim.type === undefined || isAnimTypeCompatible(anim.type, objectType));
}

/** The other half of the round trip: a stored animation, aimed at an object. */
export function animationConfigFrom(
  obj: SceneObject,
  stored: SerializedAnimation,
  delayOverride?: number,
): AnimationConfig {
  return {
    obj,
    from: stored.from,
    to: stored.to,
    delay: delayOverride ?? stored.delay,
    duration: stored.duration,
    easingName: stored.easingName,
    customEasing: stored.customEasing,
    bezier: stored.bezier,
    waypoints: stored.waypoints,
    pathRef: stored.pathRef,
    type: stored.type,
    name: stored.name,
    lane: stored.lane,
    anchor: stored.anchor,
    hasCustomFrom: stored.hasCustomFrom,
    // Normalised rather than copied: `parseSerializedAnimation` waves the spec
    // through unchecked, so a payload written by an older build arrives missing
    // whatever fields it did not have — and the renderer reads the spec with no
    // fallbacks of its own.
    textAnim: stored.textAnim ? normaliseTextAnimSpec(stored.textAnim) : undefined,
    // Normalised for the same reason. A paste into a document that holds no
    // such shape keeps the reference: it resolves to nothing and the panel
    // says so, which is re-pickable, where dropping it silently would not be.
    objectPath: stored.objectPath ? normaliseObjectPathSpec(stored.objectPath) : undefined,
    orientation: liftedOrientation(stored),
    motionBlur: stored.motionBlur,
    motionBlurIntensity: stored.motionBlurIntensity,
  };
}

export function encodeAnimationClipboard(animations: SerializedAnimation[]): string {
  const envelope: AnimationEnvelope = {
    format: ANIMATION_CLIPBOARD_FORMAT,
    version: ANIMATION_CLIPBOARD_VERSION,
    appVersion: APP_VERSION,
    animations,
  };
  return JSON.stringify(envelope);
}

/**
 * The animations carried by `text`, or null when it holds anything else.
 *
 * A payload from a newer format version is refused rather than read as far as it
 * parses, for the reason `objectClipboard` gives: a partial paste lands
 * something with silently dropped fields, which is worse than not pasting.
 */
export function decodeAnimationClipboard(text: string | null | undefined): SerializedAnimation[] | null {
  if (!text) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }

  if (!isRecord(parsed)) return null;
  if (parsed.format !== ANIMATION_CLIPBOARD_FORMAT) return null;
  if (typeof parsed.version !== 'number' || parsed.version > ANIMATION_CLIPBOARD_VERSION) return null;
  if (!Array.isArray(parsed.animations)) return null;

  const animations = parsed.animations
    .map(parseSerializedAnimation)
    .filter((anim): anim is SerializedAnimation => anim !== null);
  return animations.length > 0 ? animations : null;
}

/** Puts animations on the system clipboard. Resolves false if it could not. */
export async function writeAnimationsToClipboard(animations: SerializedAnimation[]): Promise<boolean> {
  const encoded = encodeAnimationClipboard(animations);
  unreachableClipboardFallback = encoded;
  return writeSystemText(encoded);
}

/** The animations currently on the system clipboard, or null if there are none. */
export async function readAnimationsFromClipboard(): Promise<SerializedAnimation[] | null> {
  const { readable, text } = await readSystemText();
  if (!readable) return decodeAnimationClipboard(unreachableClipboardFallback);
  return decodeAnimationClipboard(text);
}

/** Whether pasting animations would do anything, for enabling the menu item. */
export async function clipboardHasAnimations(): Promise<boolean> {
  return (await readAnimationsFromClipboard()) !== null;
}
