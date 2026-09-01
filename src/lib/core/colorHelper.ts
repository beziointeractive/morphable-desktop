/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { getRgbaColor, getActiveBackdropBlur } from './blurHelper';
import type { ObjectProps, ObjectType } from '@/engine/Types';

/** Object types backed by an external media source rather than drawn geometry. */
export function isMediaType(objectType?: ObjectType): boolean {
    return objectType === 'image' || objectType === 'svg' || objectType === 'video' || objectType === 'audio';
}

/** Bounding box a gradient is mapped onto, for shapes whose geometry isn't origin-aligned. */
export interface ShapeFillBounds {
    minX: number;
    minY: number;
    width: number;
    height: number;
}

/** Fallbacks used when a fill names no colour of its own. */
const DEFAULT_FILL = '#ffffff';
const DEFAULT_GRADIENT_END = '#000000';

/**
 * The colour a solid fill paints with.
 *
 * `bgColor`, `color` and `textColor` are three names the same fill has had, and
 * the order between them is what the canvas actually honours. The property
 * panel resolves its swatch through here too, so a preview cannot disagree with
 * what gets drawn — it used to, by reaching for `gradientColor1` on a fill that
 * was not a gradient.
 */
export function resolveSolidFill(props: Partial<ObjectProps>): string {
    return props.bgColor || props.color || props.textColor || DEFAULT_FILL;
}

/** First stop of a gradient fill, which falls back to the solid colour. */
export function resolveGradientStart(props: Partial<ObjectProps>): string {
    return props.gradientColor1 || props.color || props.textColor || DEFAULT_FILL;
}

/**
 * The colour a fill shows, whichever kind of fill it is.
 *
 * The question every swatch actually asks, and it was answered three ways: two
 * panels each kept a private copy of this, and a third reached for
 * `gradientColor1` on a fill that was not a gradient — the exact failure the
 * comment above `resolveSolidFill` says was closed. Switching a box from Linear
 * back to Solid writes only `gradientType`, leaving `gradientColor1` behind, so
 * the staging form offered the abandoned gradient's first stop as the colour to
 * animate from while the canvas painted the solid one.
 */
export function resolveFillStop(props: Partial<ObjectProps>): string {
    return props.gradientType && props.gradientType !== 'solid'
        ? resolveGradientStart(props)
        : resolveSolidFill(props);
}

/**
 * Where a gradient starts and ends when the object has not said.
 *
 * Radial and linear want different defaults — a radial one starts at the centre
 * and reaches to the top, a linear one runs left to right across the middle —
 * and that was spelled out at seven sites, three of which had it unconditionally
 * linear. The engine's own animatable-property defaults were among them, so a
 * radial gradient with any animation on it was released to the *left edge*
 * rather than the centre and visibly jumped there.
 */
type GradientPoint = { x: number; y: number };

export const LINEAR_GRADIENT_START: GradientPoint = { x: 0, y: 0.5 };
export const LINEAR_GRADIENT_END: GradientPoint = { x: 1, y: 0.5 };
export const RADIAL_GRADIENT_CENTRE: GradientPoint = { x: 0.5, y: 0.5 };
export const RADIAL_GRADIENT_EDGE: GradientPoint = { x: 0.5, y: 0 };

function isRadial(props: Partial<ObjectProps>): boolean {
    return props.gradientType === 'radial';
}

/** Where this object's gradient begins, stored or defaulted. */
export function resolveGradientStartPoint(props: Partial<ObjectProps>): GradientPoint {
    if (props.gradientStart) return props.gradientStart;
    return isRadial(props) ? RADIAL_GRADIENT_CENTRE : LINEAR_GRADIENT_START;
}

/** Where this object's gradient ends, stored or defaulted. */
export function resolveGradientEndPoint(props: Partial<ObjectProps>): GradientPoint {
    if (props.gradientEnd) return props.gradientEnd;
    return isRadial(props) ? RADIAL_GRADIENT_EDGE : LINEAR_GRADIENT_END;
}

/** Last stop of a gradient fill. */
export function resolveGradientEnd(props: Partial<ObjectProps>): string {
    return props.gradientColor2 || DEFAULT_GRADIENT_END;
}

/**
 * Opacity of a gradient's first stop, 0-1.
 *
 * A stop carries its own — a gradient that fades out is one colour going
 * transparent, not two colours dimmed together — and falls back to the
 * fill-wide `colorOpacity` where it has none of its own. That fallback is what
 * keeps a gradient authored before stops had their own alpha looking the same:
 * back then one number covered both, and reading its absence as fully opaque
 * would brighten every such fill on open.
 */
export function resolveGradientStartOpacity(props: Partial<ObjectProps>): number {
    return props.gradientColor1Opacity ?? props.colorOpacity ?? 1;
}

/** Opacity of a gradient's last stop, on the same terms as the first. */
export function resolveGradientEndOpacity(props: Partial<ObjectProps>): number {
    return props.gradientColor2Opacity ?? props.colorOpacity ?? 1;
}

/** A colour written with its opacity, left alone where there is none to fold in. */
function withOpacity(color: string, opacity: number): string {
    return opacity >= 1 ? color : getRgbaColor(color, opacity);
}

/**
 * CSS background that previews a fill in the property panel, built from the
 * same resolvers the canvas paints with.
 */
export function fillPreviewBackground(props: Partial<ObjectProps>): string {
    const start = withOpacity(resolveGradientStart(props), resolveGradientStartOpacity(props));
    const end = withOpacity(resolveGradientEnd(props), resolveGradientEndOpacity(props));
    switch (props.gradientType) {
        case 'linear':
            return `linear-gradient(to right, ${start}, ${end})`;
        case 'radial':
            return `radial-gradient(circle, ${start}, ${end})`;
        default:
            return withOpacity(resolveSolidFill(props), props.colorOpacity ?? 1);
    }
}

/**
 * Computes fill properties for Konva shapes and canvas renderers.
 * Supports Solid, Linear Gradient, and Radial Gradient fills with center-origin alignment.
 */
export function getFillProps(
    props: Partial<ObjectProps>,
    w: number,
    h: number,
    isCenterOrigin = false,
    objectType?: ObjectType,
    bounds?: ShapeFillBounds
) {
    const isMedia = isMediaType(objectType);
    const hasExplicitColor = props.bgColor !== undefined || props.color !== undefined || props.textColor !== undefined;

    let colorEnabled: boolean;
    if (isMedia) {
        colorEnabled = hasExplicitColor && props.colorEnabled !== false;
    } else if (props.colorEnabled !== undefined) {
        colorEnabled = props.colorEnabled;
    } else {
        colorEnabled = true;
    }

    if (!colorEnabled) {
        // For media types without explicit fill, clear shape.fill() to preserve Konva's default fillEnabled=true
        // (required for hit canvas detection) while preventing scene canvas white box fill.
        if (isMedia) {
            return { fill: undefined };
        }
        return { fillEnabled: false };
    }

    const backdropVal = getActiveBackdropBlur(props);
    // A fill sitting over its own backdrop blur is held back so the blur reads
    // through it. It applies to whatever opacity each part of the fill has.
    const backdropDim = backdropVal > 0 ? 0.65 : 1;
    const baseColorOpacity = props.colorOpacity !== undefined ? props.colorOpacity : 1;
    const fillOpacity = baseColorOpacity * backdropDim;
    const gType = props.gradientType || 'solid';

    if (gType === 'solid') {
        const solidColor = resolveSolidFill(props);
        return {
            fillEnabled: true,
            fillPriority: 'color',
            fill: getRgbaColor(solidColor, fillOpacity),
        };
    }

    const c1 = getRgbaColor(resolveGradientStart(props), resolveGradientStartOpacity(props) * backdropDim);
    const c2 = getRgbaColor(resolveGradientEnd(props), resolveGradientEndOpacity(props) * backdropDim);
    const colorStops = [0, c1, 1, c2];

    const startNorm = resolveGradientStartPoint(props);
    const endNorm = resolveGradientEndPoint(props);

    let startX: number;
    let startY: number;
    let endX: number;
    let endY: number;

    if (bounds) {
        startX = bounds.minX + startNorm.x * bounds.width;
        startY = bounds.minY + startNorm.y * bounds.height;
        endX = bounds.minX + endNorm.x * bounds.width;
        endY = bounds.minY + endNorm.y * bounds.height;
    } else {
        const originOffset = isCenterOrigin ? 0.5 : 0;
        startX = (startNorm.x - originOffset) * w;
        startY = (startNorm.y - originOffset) * h;
        endX = (endNorm.x - originOffset) * w;
        endY = (endNorm.y - originOffset) * h;
    }

    if (gType === 'linear') {
        return {
            fillEnabled: true,
            fillPriority: 'linear-gradient',
            fillLinearGradientStartPoint: { x: startX, y: startY },
            fillLinearGradientEndPoint: { x: endX, y: endY },
            fillLinearGradientColorStops: colorStops,
        };
    } else if (gType === 'radial') {
        let radius = props.radialRadius !== undefined
            ? props.radialRadius * Math.max(w, h)
            : Math.hypot(endX - startX, endY - startY);
        if (radius <= 0) radius = Math.max(w, h) / 2;

        return {
            fillEnabled: true,
            fillPriority: 'radial-gradient',
            fillRadialGradientStartPoint: { x: startX, y: startY },
            fillRadialGradientStartRadius: 0,
            fillRadialGradientEndPoint: { x: startX, y: startY },
            fillRadialGradientEndRadius: radius,
            fillRadialGradientColorStops: colorStops,
        };
    }

    return { fillEnabled: true, fillPriority: 'color', fill: getRgbaColor('#ffffff', fillOpacity) };
}
