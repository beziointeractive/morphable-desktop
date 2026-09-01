/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useRef } from 'react';
import { Group, Line, Arrow, Circle } from 'react-konva';
import { useEditorStore } from '@/stores/editorStore';
import { useRuntimeStore } from '@/stores/runtimeStore';
import { useHistoryStore } from '@/stores/historyStore';
import { UpdatePropertyCommand } from '@/engine/commands/UpdatePropertyCommand';
import type Konva from 'konva';
import type { ObjectProps } from '@/engine/Types';
import { resolveGradientEndPoint, resolveGradientStartPoint } from '@/lib/core/colorHelper';
import { authoredDimension } from '@/lib/spatial/objectSize';
import { HANDLE_RADIUS_PX, HANDLE_STROKE_PX } from '@/lib/interaction/handleMetrics';

/** The box the gradient handles span when the object declares no size. */
const DEFAULT_GRADIENT_BOX = 100;

export function GradientDirectionOverlay({ stageScale = 1 }: { stageScale?: number }) {
  const selectedIds = useEditorStore(s => s.selectedIds);
  const objects = useRuntimeStore(s => s.objects);
  const activeGradientObjId = useRuntimeStore(s => s.activeGradientObjId);
  const dragStartPropsRef = useRef<Partial<ObjectProps> | null>(null);

  if (selectedIds.length !== 1) return null;
  if (!activeGradientObjId || activeGradientObjId !== selectedIds[0]) return null;

  const obj = objects.find(o => o.id === selectedIds[0]);
  if (!obj || obj.props.colorEnabled === false) return null;

  const gType = obj.props.gradientType;
  if (gType !== 'linear' && gType !== 'radial') return null;

  const props = obj.props;
  const w = authoredDimension(props.width, props.size, DEFAULT_GRADIENT_BOX);
  const h = authoredDimension(props.height, props.size, DEFAULT_GRADIENT_BOX);
  const scale = props.scale ?? 1;

  const startNorm = resolveGradientStartPoint(props);
  const endNorm = resolveGradientEndPoint(props);

  const localStartX = (startNorm.x - 0.5) * w;
  const localStartY = (startNorm.y - 0.5) * h;
  const localEndX = (endNorm.x - 0.5) * w;
  const localEndY = (endNorm.y - 0.5) * h;

  /** Converts a handle's local position back into the 0..1 gradient coordinate space. */
  const toNormalizedPoint = (node: Konva.Node) => ({
    x: node.x() / w + 0.5,
    y: node.y() / h + 0.5,
  });

  const buildEndProps = (node: Konva.Node): Partial<ObjectProps> => {
    const updates: Partial<ObjectProps> = { gradientEnd: toNormalizedPoint(node) };
    if (gType === 'radial') {
      const radiusPx = Math.hypot(node.x() - localStartX, node.y() - localStartY);
      updates.radialRadius = radiusPx / Math.max(w, h);
    }
    return updates;
  };

  const commitDrag = (newProps: Partial<ObjectProps>) => {
    if (!dragStartPropsRef.current) return;
    useHistoryStore.getState().executeCommand(
      new UpdatePropertyCommand(obj.id, dragStartPropsRef.current, newProps, { coalesce: false })
    );
    dragStartPropsRef.current = null;
  };

  const handleStartDragStart = () => {
    dragStartPropsRef.current = {
      gradientStart: { ...resolveGradientStartPoint(props) },
    };
  };

  const handleStartDragMove = (e: Konva.KonvaEventObject<DragEvent>) => {
    useRuntimeStore.getState().updateObject(obj, { gradientStart: toNormalizedPoint(e.target) });
  };

  const handleStartDragEnd = (e: Konva.KonvaEventObject<DragEvent>) => {
    commitDrag({ gradientStart: toNormalizedPoint(e.target) });
  };

  const handleEndDragStart = () => {
    dragStartPropsRef.current = {
      gradientEnd: { ...resolveGradientEndPoint(props) },
      radialRadius: props.radialRadius,
    };
  };

  const handleEndDragMove = (e: Konva.KonvaEventObject<DragEvent>) => {
    useRuntimeStore.getState().updateObject(obj, buildEndProps(e.target));
  };

  const handleEndDragEnd = (e: Konva.KonvaEventObject<DragEvent>) => {
    commitDrag(buildEndProps(e.target));
  };

  const radialRadiusPx = props.radialRadius !== undefined
    ? props.radialRadius * Math.max(w, h)
    : Math.hypot(localEndX - localStartX, localEndY - localStartY);

  /**
   * Handles are screen-constant, like every other overlay's.
   *
   * The group below re-scales the drawing by the object's own scale, and the
   * stage scales it again by the zoom, so a local unit is worth
   * `scale * stageScale` screen pixels and the handle sizes are divided
   * through by exactly that. Sizing in local units with a floor — as this
   * used to — clamped the wrong quantity: the floor multiplied by a large
   * object scale put hand-sized handles on a big shape and dots on a small
   * one, and nothing compensated the zoom at all.
   */
  const objScale = Math.max(0.1, scale);
  const unit = (1 / (stageScale || 1)) / objScale;
  const handleRadius = HANDLE_RADIUS_PX * unit;
  const strokeW = HANDLE_STROKE_PX * unit;

  return (
    <Group
      x={props.x}
      y={props.y}
      rotation={props.rotate || 0}
      scaleX={scale}
      scaleY={scale}
    >
      {gType === 'linear' && (
        <>
          <Arrow
            points={[localStartX, localStartY, localEndX, localEndY]}
            stroke="#3b82f6"
            fill="#3b82f6"
            strokeWidth={strokeW}
            pointerLength={10 * unit}
            pointerWidth={10 * unit}
            dash={[4 * unit, 4 * unit]}
            listening={false}
          />
        </>
      )}

      {gType === 'radial' && (
        <>
          <Circle
            x={localStartX}
            y={localStartY}
            radius={radialRadiusPx}
            stroke="#3b82f6"
            strokeWidth={strokeW * 0.75}
            dash={[4 * unit, 4 * unit]}
            listening={false}
          />
          <Line
            points={[localStartX, localStartY, localEndX, localEndY]}
            stroke="#3b82f6"
            strokeWidth={strokeW}
            dash={[3 * unit, 3 * unit]}
            listening={false}
          />
        </>
      )}

      {/* Start / Center handle */}
      <Circle
        x={localStartX}
        y={localStartY}
        radius={handleRadius}
        fill="#3b82f6"
        stroke="#ffffff"
        strokeWidth={strokeW * 0.75}
        draggable
        onDragStart={handleStartDragStart}
        onDragMove={handleStartDragMove}
        onDragEnd={handleStartDragEnd}
      />

      {/* End / Radius handle */}
      <Circle
        x={localEndX}
        y={localEndY}
        radius={handleRadius}
        fill="#3b82f6"
        stroke="#ffffff"
        strokeWidth={strokeW * 0.75}
        draggable
        onDragStart={handleEndDragStart}
        onDragMove={handleEndDragMove}
        onDragEnd={handleEndDragEnd}
      />
    </Group>
  );
}
