/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { GradientType } from '@/engine/Types';
import { unsetValue } from '@/lib/core/propertyDescriptors';
import { LINEAR_GRADIENT_END, LINEAR_GRADIENT_START } from '@/lib/core/colorHelper';
import { DEFAULT_PERSPECTIVE } from '@/lib/spatial/perspective3d';

/**
 * What a staged animation starts from for a property the object has not set.
 *
 * From the descriptor table rather than typed here, because these disagreed
 * with every other surface and, in two cases, with themselves: `fromStrokeWidth`
 * fell back to 0 in the same object literal where `toStrokeWidth` fell back to
 * 1, so a stroke animation staged on an object with no stroke was a fade-in
 * from nothing that nobody asked for.
 */
const UNSET_SHADOW_BLUR = unsetValue('shadowBlur', 0);
const UNSET_STROKE_WIDTH = unsetValue('strokeWidth', 1);

/** Seed values for the staged "animate a single property" editor (from/to pairs). */
export const DEFAULT_PROPERTY_ANIM_PROPS = {
  fromScale: 1, toScale: 1,
  fromRotate: 0, toRotate: 0,
  fromX: 0, fromY: 0, toX: 0, toY: 0,
  fromOpacity: 1, toOpacity: 1,
  fromColorEnabled: true, toColorEnabled: true,
  fromColorOpacity: 1, toColorOpacity: 1,
  // A gradient stop carries its own alpha, so each end of the animation needs
  // one per stop rather than the single fill-wide figure above.
  fromGradientColor1Opacity: 1, toGradientColor1Opacity: 1,
  fromGradientColor2Opacity: 1, toGradientColor2Opacity: 1,
  fromGradientType: 'solid' as GradientType, toGradientType: 'solid' as GradientType,
  fromColor: '#ffffff', toColor: '#ffffff',
  fromGradientColor2: '#000000', toGradientColor2: '#000000',
  // Linear, because a bag with no gradient type in it is a linear one. The
  // seeder overwrites both with the object's own type-aware defaults the moment
  // there is an object to read them from.
  fromGradientStart: { ...LINEAR_GRADIENT_START }, toGradientStart: { ...LINEAR_GRADIENT_START },
  fromGradientEnd: { ...LINEAR_GRADIENT_END }, toGradientEnd: { ...LINEAR_GRADIENT_END },
  fromRadialRadius: 0.5, toRadialRadius: 0.5,
  fromShadow: true, fromShadowColor: '#000000', fromShadowBlur: UNSET_SHADOW_BLUR, fromShadowOffsetX: 0, fromShadowOffsetY: 0, fromShadowOpacity: 1,
  toShadow: true, toShadowColor: '#000000', toShadowBlur: UNSET_SHADOW_BLUR, toShadowOffsetX: 0, toShadowOffsetY: 0, toShadowOpacity: 1,
  fromVisible: true, toVisible: true,
  fromWidth: 100, fromHeight: 100, toWidth: 100, toHeight: 100,
  fromCornerRadius: 0, toCornerRadius: 0,
  fromStroke: true, fromStrokeColor: '#000000', fromStrokeWidth: UNSET_STROKE_WIDTH, fromStrokeOpacity: 1,
  toStroke: true, toStrokeColor: '#000000', toStrokeWidth: UNSET_STROKE_WIDTH, toStrokeOpacity: 1,
  fromSkewX: 0, toSkewX: 0, fromSkewY: 0, toSkewY: 0,
  fromRotateX: 0, toRotateX: 0, fromRotateY: 0, toRotateY: 0,
  fromPerspective: DEFAULT_PERSPECTIVE, toPerspective: DEFAULT_PERSPECTIVE,
  fromVolume: 1, toVolume: 1,
  fromBlur: 0, toBlur: 0,
  fromBackdropBlur: 0, toBackdropBlur: 0,
};

export type PropertyAnimProps = typeof DEFAULT_PROPERTY_ANIM_PROPS;
