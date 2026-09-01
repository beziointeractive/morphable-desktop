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
import type { ObjectProps } from '@/engine/Types';
import { applyTextTransform } from './textCase';

/** Which of a text object's dimensions are laid out from its content. */
function autoDimensions(props: Partial<ObjectProps>): { autoWidth: boolean; autoHeight: boolean } {
    const autoResize = props.autoResize || 'both';
    return {
        autoWidth: autoResize === 'both' || autoResize === 'horizontal',
        autoHeight: autoResize === 'both' || autoResize === 'vertical',
    };
}

/**
 * The size a text object occupies on the canvas.
 *
 * Auto-resizing text carries no width/height of its own, so anything that needs
 * concrete numbers (animation targets, ghost previews, the property panel) has
 * to measure the string rather than fall back to an arbitrary default.
 */
export function measureTextSize(props: Partial<ObjectProps>): { width: number; height: number } {
    const { autoWidth, autoHeight } = autoDimensions(props);

    const node = new Konva.Text({
        text: applyTextTransform(props.text || '', props.textTransform),
        fontSize: props.fontSize || 16,
        fontFamily: props.fontFamily || 'sans-serif',
        fontStyle: String(props.fontWeight || '400'),
        lineHeight: props.lineHeight || 1.2,
        letterSpacing: props.letterSpacing || 0,
        align: props.textAlign || 'left',
        wrap: autoWidth ? 'none' : 'word',
        ...(autoWidth ? {} : { width: props.width || 200 }),
        ...(autoHeight ? {} : { height: props.height || 50 }),
    });

    const size = { width: node.width(), height: node.height() };
    node.destroy();
    return size;
}

/**
 * Drops the dimensions a text object derives from its content.
 *
 * Handing an auto-sized text node a stale width re-wraps it, and a stale height
 * makes Konva drop the lines that no longer fit — so a copy of the props used
 * for rendering must keep those dimensions unset.
 */
export function clearAutoTextDimensions<T extends Partial<ObjectProps>>(props: T): T {
    const { autoWidth, autoHeight } = autoDimensions(props);
    const cleared = { ...props };

    if (autoWidth) cleared.width = undefined;
    if (autoHeight) cleared.height = undefined;

    return cleared;
}
