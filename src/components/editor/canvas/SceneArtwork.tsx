/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { memo, useMemo, type ReactNode, type RefObject } from 'react';
import type Konva from 'konva';
import { Group, Rect } from 'react-konva';
import type { SceneTreeNode } from '@/lib/scene/sceneTree';
import type { SceneObject } from '@/engine/Types';
import { applyHomography, type Homography } from '@/lib/spatial/perspective3d';
import { PathRecorder, asTracingContext } from '@/lib/animation/pathRecorder';
import { traceObjectOutline } from '@/lib/shape/canvasPath';
import { getNativeContext } from '@/lib/interaction/konvaHelpers';
import { isRenderable } from '@/lib/scene/objectHierarchy';
import { SCENE_CONTENT_NAME, SCENE_BACKGROUND_NAME } from '@/lib/core/constants';
import { WARP_ATTR } from '@/lib/spatial/perspectiveRender';
import { EditorObject } from './EditorObject';
import { EditorGroup } from './EditorGroup';

function createClipFunc(maskObj: SceneObject) {
    return function (this: Konva.Group, ctx: Konva.Context) {
        const node = this.findOne(`#${maskObj.id}`);
        const placement = node
            ? {
                x: node.x(),
                y: node.y(),
                rotate: node.rotation(),
                scaleX: node.scaleX(),
                scaleY: node.scaleY(),
            }
            : undefined;

        const raw = getNativeContext(ctx);
        const warp = this.getAttr(WARP_ATTR) as Homography | undefined;
        if (!warp) {
            traceObjectOutline(raw, maskObj, placement);
            return;
        }

        const recorder = new PathRecorder();
        traceObjectOutline(asTracingContext(recorder), maskObj, placement);

        raw.beginPath();
        for (const ring of recorder.outline()) {
            let started = false;
            for (const point of ring) {
                const landed = applyHomography(warp, point);
                if (!landed) continue;
                if (started) raw.lineTo(landed.x, landed.y);
                else raw.moveTo(landed.x, landed.y);
                started = true;
            }
            if (started) raw.closePath();
        }
    };
}

const clipFuncCache = new WeakMap<SceneObject, (this: Konva.Group, ctx: Konva.Context) => void>();

function getClipFunc(maskObj: SceneObject): (this: Konva.Group, ctx: Konva.Context) => void {
    let fn = clipFuncCache.get(maskObj);
    if (!fn) {
        fn = createClipFunc(maskObj);
        clipFuncCache.set(maskObj, fn);
    }
    return fn;
}

export interface SceneArtworkProps {
    sceneTree: readonly SceneTreeNode[];
    objects: readonly SceneObject[];
    sceneX: number;
    sceneY: number;
    stageWidth: number;
    stageHeight: number;
    clipToCanvas: boolean;
    backgroundColor: string;
    gridLines?: ReactNode;
    enteredGroupPath: readonly string[];
    handleSelect: (id: string, multi: boolean) => void;
    handleTransform: (shape: Konva.Node) => void;
    handleDragEnd: (shape: Konva.Node) => void;
    registerShape: (id: string, shape: Konva.Node) => void;
    handleObjectContextMenu: (e: Konva.KonvaEventObject<PointerEvent>, objId: string) => void;
    sceneGroupRef?: RefObject<Konva.Group | null>;
}

function SceneArtworkImpl({
    sceneTree,
    objects,
    sceneX,
    sceneY,
    stageWidth,
    stageHeight,
    clipToCanvas,
    backgroundColor,
    gridLines,
    enteredGroupPath,
    handleSelect,
    handleTransform,
    handleDragEnd,
    registerShape,
    handleObjectContextMenu,
    sceneGroupRef,
}: SceneArtworkProps) {
    const audioObjects = useMemo(
        () => objects.filter(o => o.type === 'audio'),
        [objects]
    );

    const renderSceneNode = (
        node: SceneTreeNode,
        parentLocked: boolean = false,
        ancestorsEntered: boolean = true,
    ): ReactNode => {
        const isLocked = parentLocked || node.obj.props.locked === true;
        const isDraggable = !isLocked && ancestorsEntered;

        if (node.obj.type !== 'group') {
            if (!isRenderable(node.obj)) return null;

            return (
                <EditorObject
                    key={node.obj.id}
                    sceneObject={node.obj}
                    objectProps={node.obj.props}
                    draggable={isDraggable}
                    onSelect={handleSelect}
                    onTransform={handleTransform}
                    onDragEnd={handleDragEnd}
                    registerShape={registerShape}
                    onContextMenu={handleObjectContextMenu}
                />
            );
        }

        const isGroupEntered = enteredGroupPath.includes(node.obj.id);
        const childrenAncestorsEntered = ancestorsEntered && isGroupEntered;

        return (
            <EditorGroup
                key={node.obj.id}
                sceneObject={node.obj}
                objectProps={node.obj.props}
                clipFunc={node.maskObj ? getClipFunc(node.maskObj) : undefined}
                draggable={isDraggable}
                registerShape={registerShape}
                onDragEnd={handleDragEnd}
            >
                {node.children.map(child => renderSceneNode(child, isLocked, childrenAncestorsEntered))}
            </EditorGroup>
        );
    };

    return (
        <Group
            ref={sceneGroupRef}
            name={SCENE_CONTENT_NAME}
            x={sceneX}
            y={sceneY}
            clipX={clipToCanvas ? 0 : undefined}
            clipY={clipToCanvas ? 0 : undefined}
            clipWidth={clipToCanvas ? stageWidth : undefined}
            clipHeight={clipToCanvas ? stageHeight : undefined}
        >
            <Rect
                name={SCENE_BACKGROUND_NAME}
                x={0}
                y={0}
                width={stageWidth}
                height={stageHeight}
                fill={backgroundColor}
                listening={false}
            />

            {gridLines}

            {sceneTree.map(node => renderSceneNode(node))}

            {audioObjects.map(obj => (
                <EditorObject
                    key={obj.id}
                    sceneObject={obj}
                    objectProps={obj.props}
                    draggable={!obj.props.locked}
                    onSelect={handleSelect}
                    onTransform={handleTransform}
                    onDragEnd={handleDragEnd}
                    registerShape={registerShape}
                    onContextMenu={handleObjectContextMenu}
                />
            ))}
        </Group>
    );
}

export const SceneArtwork = memo(SceneArtworkImpl);
