/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { Animation } from '@/engine/Types';
import { TEXT_ANIM_KIND_LABELS, TEXT_ANIM_MODE_LABELS } from '../text/textAnimSpec';
import {
  LucideVideo, Maximize2, MoveRight, Route,
  Spline, Type, Snowflake, Eye, RotateCcw, Move, Layers, Palette, Box,
  ArrowLeftRight, Square, SquareDashed, Compass, Volume2, Grid2X2, Sun, Shapes, LucideIcon
} from 'lucide-react';

export interface AnimationMetadata {
  /** What to show: the user's name for this animation, or {@link typeLabel}. */
  label: string;
  /**
   * The name the animation's type earns on its own.
   *
   * Kept beside `label` so a renamed animation is still findable by what it
   * does — the animation search matches both.
   */
  typeLabel: string;
  color: string; // Badge / icon theme color class string (e.g. 'bg-indigo-500/15 text-indigo-400')
  trackBgColor: string;
  trackBorderColor: string;
  trackTextColor: string;
  solidBgColor: string; // Solid non-transparent background for point keyframes
  solidBorderColor: string; // Solid border for point keyframes
  Icon: LucideIcon;
}

/**
 * Accepts either a runtime Animation or a timeline item's data payload, which
 * additionally carries `mediaType`/`name` for media clips and uses the
 * pseudo-type 'media' that never appears on real animations.
 */
export type AnimationMetadataInput = Partial<Animation> & {
  mediaType?: 'video' | 'audio';
  name?: string;
};

/**
 * The name a timeline bar and a card header show.
 *
 * Text animations name their mode and kind rather than reading "Text": chaining
 * means an entrance and an exit routinely sit on one object, and two identical
 * purple bars are told apart only by where they happen to fall.
 */
function resolveLabel(anim: AnimationMetadataInput | null | undefined, primaryType?: string): string {
  const animType = anim?.type;

  if (animType === 'text' && anim?.textAnim) {
    const { mode, kind } = anim.textAnim;
    return `Text ${TEXT_ANIM_MODE_LABELS[mode].toLowerCase()} · ${TEXT_ANIM_KIND_LABELS[kind].toLowerCase()}`;
  }
  // Named for the same reason: a `move` is one of four movement types, and four
  // identical indigo bars are told apart only by where they happen to fall.
  if (animType === 'move' && anim?.objectPath) return 'Move · path';
  // Explicit, because the generic title-caser below would render "VideoFreeze".
  if (animType === 'videoFreeze') return 'Video Freeze';
  if (animType === 'visibility') return 'Hide / Show';
  if (animType === 'cornerRadius') return 'Corner Radius';
  if (animType === 'rotate3d') return '3D Rotate';
  if (animType === 'backgroundBlur' || animType === 'backdropBlur') return 'Background Blur';
  if (animType) return animType.charAt(0).toUpperCase() + animType.slice(1);

  if (primaryType === 'audio') return 'Volume';
  if (anim?.textAnim) return 'Text';
  if (anim?.to?.display !== undefined) return 'Visibility';
  if (anim?.waypoints) return 'Waypoints';
  if (anim?.bezier) return 'Bezier';
  return 'Direct';
}

export function getAnimationMetadata(
  anim: AnimationMetadataInput | null | undefined,
  primaryType?: string
): AnimationMetadata {
  const animType = anim?.type;
  const isTextAnim = animType === 'text' || !!anim?.textAnim;
  const isFreeze = animType === 'videoFreeze';
  const hasDisplayTo = anim?.to?.display !== undefined;
  const hasWaypoints = !!anim?.waypoints;
  const hasBezier = !!anim?.bezier;

  if (animType === 'media') {
    const isVideo = (anim?.mediaType || primaryType) === 'video';
    const clipLabel = isVideo ? 'Video Clip' : 'Audio Clip';
    return {
      label: anim?.name || clipLabel,
      typeLabel: clipLabel,
      color: 'bg-emerald-500/15 text-emerald-400',
      trackBgColor: 'bg-emerald-500/25 hover:bg-emerald-500/35',
      trackBorderColor: 'border-emerald-500/50',
      trackTextColor: 'text-emerald-300',
      solidBgColor: 'bg-emerald-500',
      solidBorderColor: 'border-emerald-400',
      Icon: isVideo ? LucideVideo : Volume2,
    };
  }

  const typeLabel = resolveLabel(anim, primaryType);
  // A renamed animation goes by that name everywhere its label is shown — the
  // card header, the timeline bar — while the type name stays available to
  // whatever still needs to say what the animation actually does.
  const label = anim?.name?.trim() || typeLabel;

  // Color classes match the AnimationList reference theme.
  const color = (animType
    && ({
      scale: 'bg-indigo-500/15 text-indigo-400',
      rotate: 'bg-indigo-500/15 text-indigo-400',
      move: 'bg-indigo-500/15 text-indigo-400',
      opacity: 'bg-pink-500/15 text-pink-400',
      color: 'bg-pink-500/15 text-pink-400',
      shadow: 'bg-pink-500/15 text-pink-400',
      visibility: 'bg-cyan-500/15 text-cyan-400',
      resize: 'bg-cyan-500/15 text-cyan-400',
      cornerRadius: 'bg-cyan-500/15 text-cyan-400',
      stroke: 'bg-cyan-500/15 text-cyan-400',
      skew: 'bg-indigo-500/15 text-indigo-400',
      rotate3d: 'bg-indigo-500/15 text-indigo-400',
      volume: 'bg-cyan-500/15 text-cyan-400',
      morph: 'bg-indigo-500/15 text-indigo-400',
      blur: 'bg-pink-500/15 text-pink-400',
      backgroundBlur: 'bg-pink-500/15 text-pink-400',
      backdropBlur: 'bg-pink-500/15 text-pink-400',
      text: 'bg-purple-500/15 text-purple-400'
    }[animType as string])) || (primaryType === 'audio'
      ? 'bg-cyan-500/15 text-cyan-400'
      : isFreeze
        ? 'bg-blue-500/15 text-blue-400'
        : isTextAnim
          ? 'bg-purple-500/15 text-purple-400'
          : hasDisplayTo
            ? 'bg-cyan-500/15 text-cyan-400'
            : hasWaypoints
              ? 'bg-emerald-500/15 text-emerald-400'
              : hasBezier
                ? 'bg-amber-500/15 text-amber-400'
                : 'bg-blue-500/15 text-blue-400');

  const Icon: LucideIcon = (animType
    && ({
      scale: Maximize2,
      rotate: RotateCcw,
      move: Move,
      opacity: Layers,
      color: Palette,
      shadow: Box,
      visibility: Eye,
      resize: ArrowLeftRight,
      cornerRadius: Square,
      stroke: SquareDashed,
      skew: Compass,
      rotate3d: Box,
      volume: Volume2,
      morph: Shapes,
      blur: Sun,
      backgroundBlur: Grid2X2,
      backdropBlur: Grid2X2,
      text: Type
    }[animType as string])) || (isFreeze
      ? Snowflake
      : primaryType === 'audio'
        ? Volume2
        : primaryType === 'video'
          ? LucideVideo
        : isTextAnim
          ? Type
          : hasDisplayTo
            ? Eye
            : hasWaypoints
              ? Route
              : hasBezier
                ? Spline
                : MoveRight);

  let trackBgColor = 'bg-blue-500/25 hover:bg-blue-500/35';
  let trackBorderColor = 'border-blue-500/50';
  let trackTextColor = 'text-blue-300';
  let solidBgColor = 'bg-blue-500';
  let solidBorderColor = 'border-blue-400';

  if (color.includes('indigo')) {
    trackBgColor = 'bg-indigo-500/25 hover:bg-indigo-500/35';
    trackBorderColor = 'border-indigo-500/50';
    trackTextColor = 'text-indigo-300';
    solidBgColor = 'bg-indigo-500';
    solidBorderColor = 'border-indigo-400';
  } else if (color.includes('pink')) {
    trackBgColor = 'bg-pink-500/25 hover:bg-pink-500/35';
    trackBorderColor = 'border-pink-500/50';
    trackTextColor = 'text-pink-300';
    solidBgColor = 'bg-pink-500';
    solidBorderColor = 'border-pink-400';
  } else if (color.includes('cyan')) {
    trackBgColor = 'bg-cyan-500/25 hover:bg-cyan-500/35';
    trackBorderColor = 'border-cyan-500/50';
    trackTextColor = 'text-cyan-300';
    solidBgColor = 'bg-cyan-500';
    solidBorderColor = 'border-cyan-400';
  } else if (color.includes('purple')) {
    trackBgColor = 'bg-purple-500/25 hover:bg-purple-500/35';
    trackBorderColor = 'border-purple-500/50';
    trackTextColor = 'text-purple-300';
    solidBgColor = 'bg-purple-500';
    solidBorderColor = 'border-purple-400';
  } else if (color.includes('emerald')) {
    trackBgColor = 'bg-emerald-500/25 hover:bg-emerald-500/35';
    trackBorderColor = 'border-emerald-500/50';
    trackTextColor = 'text-emerald-300';
    solidBgColor = 'bg-emerald-500';
    solidBorderColor = 'border-emerald-400';
  } else if (color.includes('amber')) {
    trackBgColor = 'bg-amber-500/25 hover:bg-amber-500/35';
    trackBorderColor = 'border-amber-500/50';
    trackTextColor = 'text-amber-300';
    solidBgColor = 'bg-amber-500';
    solidBorderColor = 'border-amber-400';
  }

  return {
    label,
    typeLabel,
    color,
    trackBgColor,
    trackBorderColor,
    trackTextColor,
    solidBgColor,
    solidBorderColor,
    Icon,
  };
}
