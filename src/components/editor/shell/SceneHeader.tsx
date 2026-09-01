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
import { Group, Rect, Text } from 'react-konva';
import type { SceneMeta } from '@/engine/Types';
import { SCENE_HEADER_NAME } from '@/lib/core/constants';

/** Height of the header strip, in screen pixels. */
export const SCENE_HEADER_HEIGHT = 22;
/** Gap between the header strip and the top of the canvas, in screen pixels. */
export const SCENE_HEADER_GAP = 6;
const SCENE_HEADER_FONT_SIZE = 12;

/** Colour of the hairline around a scene's canvas. */
export const SCENE_BORDER_COLOR = 'rgba(255, 255, 255, 0.16)';
const LABEL_COLOR = 'rgba(255, 255, 255, 0.55)';
const LABEL_COLOR_SELECTED = '#ffffff';

/** How far above a scene's origin its header sits, in scene units. */
export function sceneHeaderTop(stageScale: number): number {
    return -(SCENE_HEADER_HEIGHT + SCENE_HEADER_GAP) / stageScale;
}

/** `4s`, or `4.5s` where the fraction matters. */
export function formatSceneDuration(ms: number): string {
    const seconds = ms / 1000;
    return `${Number.isInteger(seconds) ? seconds : seconds.toFixed(1)}s`;
}

interface SceneHeaderProps {
    scene: SceneMeta;
    /** The canvas' width in scene units, which the header spans. */
    width: number;
    /** Stage scale times zoom — what a screen pixel is worth in scene units. */
    stageScale: number;
    selected: boolean;
    /** True while this scene's name is being edited in the overlay input. */
    renaming: boolean;
    onPointerDown: (e: Konva.KonvaEventObject<MouseEvent>) => void;
    onDoubleClick: () => void;
}

/**
 * The label above a scene's canvas, and the surface used to drag it.
 *
 * Drawn inside the stage rather than as HTML over it so that it pans and zooms
 * with the canvas it names — which is what having several canvases side by side
 * will require, each carrying its own label.
 *
 * Its dimensions are divided by the stage scale so the strip stays the same size
 * on screen at any zoom: it is editor furniture, not part of the artwork, and a
 * label that grew with the canvas would swamp it.
 *
 * The drag itself is not handled here. It belongs with the viewport's other
 * canvas gestures — panning, the rubber band — which are all driven from the
 * stage's pointer handlers, so that only one of them can be in progress at a
 * time and each can see what the others are doing.
 */
export function SceneHeader({
    scene,
    width,
    stageScale,
    selected,
    renaming,
    onPointerDown,
    onDoubleClick,
}: SceneHeaderProps) {
    const height = SCENE_HEADER_HEIGHT / stageScale;
    const fontSize = SCENE_HEADER_FONT_SIZE / stageScale;

    return (
        <Group
            name={SCENE_HEADER_NAME}
            x={scene.x}
            y={scene.y + sceneHeaderTop(stageScale)}
            onMouseDown={onPointerDown}
            onDblClick={onDoubleClick}
            onMouseEnter={(e) => {
                const container = e.target.getStage()?.container();
                if (container) container.style.cursor = 'move';
            }}
            onMouseLeave={(e) => {
                const container = e.target.getStage()?.container();
                if (container) container.style.cursor = 'default';
            }}
        >
            {/* The drag surface. Invisible, but deliberately not
                `listening={false}`: the whole strip above the canvas is the
                handle, so there is somewhere to grab where the label does not
                reach. Konva ignores a fill of `transparent` for hit testing,
                hence an alpha that rounds to nothing instead. */}
            <Rect x={0} y={0} width={width} height={height} fill="rgba(0,0,0,0.001)" />

            {/* Hidden while renaming: the HTML input takes its place, and two
                copies of the name at slightly different metrics read as a
                rendering fault. */}
            {!renaming && (
                <Text
                    x={0}
                    y={0}
                    height={height}
                    verticalAlign="middle"
                    text={`${scene.name} · ${formatSceneDuration(scene.duration)}`}
                    fontSize={fontSize}
                    fontFamily="Inter, system-ui, sans-serif"
                    fill={selected ? LABEL_COLOR_SELECTED : LABEL_COLOR}
                    listening={false}
                />
            )}
        </Group>
    );
}
