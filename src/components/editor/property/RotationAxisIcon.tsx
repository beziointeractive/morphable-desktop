/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { GizmoAxis } from '@/lib/spatial/perspectiveGizmo';

/**
 * The one place the three axes are given a colour.
 *
 * The panel names a ring and the canvas draws it, and the only thing tying the
 * two together is that they are the same colour — nothing else on screen says
 * that the box marked with a red glyph is the red ring. Imported by both rather
 * than written out twice, because two hex strings that must agree and are three
 * files apart do not stay agreeing.
 *
 * X and Y are the reds and greens the position boxes already use, so an axis
 * means the same colour everywhere in the panel. Z is the editor's accent,
 * which is also the transformer's own — apt, since the Z ring and the
 * transformer's rotate handle turn the same property.
 */
export const AXIS_COLOUR: Record<GizmoAxis, string> = {
    x: '#ff5252',
    y: '#4caf50',
    z: '#3b82f6',
};

/** What each box is called, for the tooltip and the accessible name. */
export const AXIS_LABEL: Record<GizmoAxis, string> = {
    x: 'Rotate X',
    y: 'Rotate Y',
    z: 'Rotate Z',
};

interface RotationAxisIconProps {
    axis: GizmoAxis;
    className?: string;
}

/**
 * A turn about one axis, drawn.
 *
 * Hand-written rather than taken from lucide, which has one generic 3D-rotate
 * glyph and no per-axis set — three copies of the same icon beside three
 * different boxes would say nothing at all. Inline SVG for a bespoke graphic is
 * what `EasingCurveThumb` and the timeline playhead already do.
 *
 * Each glyph is the circle that axis actually sweeps, seen from where the gizmo
 * is viewed from: turning about the horizontal axis traces a circle standing on
 * edge, so it reads as a narrow upright ellipse; about the vertical axis, a flat
 * one; and about the viewing direction, a full circle with the axis coming
 * straight out at the centre.
 */
export function RotationAxisIcon({ axis, className }: RotationAxisIconProps) {
    return (
        <svg
            viewBox="0 0 16 16"
            className={className}
            fill="none"
            stroke="currentColor"
            strokeWidth={1.4}
            strokeLinecap="round"
            aria-hidden="true"
            focusable="false"
        >
            {axis === 'x' && (
                <>
                    <line x1="1.5" y1="8" x2="14.5" y2="8" opacity={0.55} />
                    <ellipse cx="8" cy="8" rx="3.4" ry="6" />
                </>
            )}
            {axis === 'y' && (
                <>
                    <line x1="8" y1="1.5" x2="8" y2="14.5" opacity={0.55} />
                    <ellipse cx="8" cy="8" rx="6" ry="3.4" />
                </>
            )}
            {axis === 'z' && (
                <>
                    <circle cx="8" cy="8" r="5.6" />
                    {/* The axis itself, pointing at the viewer. */}
                    <circle cx="8" cy="8" r="1.1" fill="currentColor" stroke="none" />
                </>
            )}
        </svg>
    );
}
