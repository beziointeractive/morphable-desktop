/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { Rect } from 'react-konva';
import { useEditorStore } from '@/stores/editorStore';

const MARQUEE_STROKE = '#3b82f6';
const MARQUEE_FILL = 'rgba(59, 130, 246, 0.12)';
const MARQUEE_STROKE_WIDTH_PX = 1;

/**
 * The rubber-band rectangle drawn while selecting by drag.
 *
 * Kept as its own component subscribed to the marquee alone: the rectangle
 * changes on every pointer move, and holding it in EditorLayer's state would
 * re-render every object on the canvas sixty times a second for the sake of one
 * outline.
 */
export function SelectionMarquee({ stageScale = 1 }: { stageScale?: number }) {
    const marquee = useEditorStore(s => s.selectionMarquee);
    if (!marquee) return null;

    const scale = Number.isFinite(stageScale) && stageScale > 0 ? stageScale : 1;

    return (
        <Rect
            x={marquee.x}
            y={marquee.y}
            width={marquee.width}
            height={marquee.height}
            fill={MARQUEE_FILL}
            stroke={MARQUEE_STROKE}
            // Quoted in screen pixels so the band stays hairline at any zoom.
            strokeWidth={MARQUEE_STROKE_WIDTH_PX / scale}
            listening={false}
        />
    );
}
