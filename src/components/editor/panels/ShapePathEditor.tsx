/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useState, useRef } from 'react';
import { Group, Line, Circle, Path as KonvaPath } from 'react-konva';
import type Konva from 'konva';
import { useEditorStore } from '@/stores/editorStore';
import { useRuntimeStore } from '@/stores/runtimeStore';
import { hasTiltedAncestor } from '@/lib/spatial/groupPerspective';
import { useActiveScene } from '@/stores/runtimeStore';
import { sceneDimensions } from '@/lib/scene/sceneDimensions';
import { useProjectStore } from '@/stores/projectStore';
import { useHistoryStore } from '@/stores/historyStore';
import { UpdatePropertyCommand, DISCRETE_EDIT } from '@/engine/commands/UpdatePropertyCommand';
import { UpdateAnimationCommand } from '@/engine/commands/DeleteAnimationCommand';
import type { ShapePoint, ShapePath, SceneObject, Animation } from '@/engine/Types';
import { pointsToSVGPath, getShapePaths, getClosestPointOnShapePath, splitSegmentAt, pathElementId } from '@/lib/shape/shape';
import { STAGING_MORPH_ID } from '@/lib/core/constants';
import { getSnapResults, getSnapBoxes } from '@/lib/interaction/snapping';
import {
    CLOSE_RING_RADIUS_PX,
    CONTROL_RADIUS_PX,
    CONTROL_STROKE_PX,
    HANDLE_EMPHASIS_RADIUS_PX,
    HANDLE_RADIUS_PX,
    HANDLE_STROKE_PX,
    INDICATOR_RADIUS_PX,
    INDICATOR_STROKE_PX,
} from '@/lib/interaction/handleMetrics';
import { shapeSpace } from '@/lib/shape/shapeSpace';
import { useEscapeClaim } from '@/hooks/useEscapeClaim';
import { getMorphTargetPaths, updateMorphTargetPaths } from '@/lib/shape/morphHelper';


/** Screen-pixel radius within which the cursor closes a path being drawn. */
const CLOSE_PATH_RADIUS_PX = 20;
/** Screen-pixel distance at which a segment offers to take a new point. */
const SEGMENT_HOVER_PX = 14;
/** Screen-pixel radius around an anchor where the segment offer is suppressed. */
const ANCHOR_EXCLUSION_PX = 10;

// Resolves the object the path editor targets and whether it is currently drawing/editing it.
const useShapeEditingTarget = () => {
  const toolMode = useEditorStore((s) => s.toolMode);
  const selectedIds = useEditorStore((s) => s.selectedIds);
  const editingShapeId = useEditorStore((s) => s.editingShapeId);
  const morphEditingAnimId = useEditorStore((s) => s.morphEditingAnimId);
  const objects = useRuntimeStore((s) => s.objects);
  const animations = useRuntimeStore((s) => s.animations);

  const selectedObject: SceneObject | undefined = objects.find(
    (o) => o.id === (editingShapeId || selectedIds[0])
  );

  const morphAnim =
    morphEditingAnimId && morphEditingAnimId !== STAGING_MORPH_ID
      ? animations.find((a) => a.id === morphEditingAnimId)
      : null;
  const isEditingStagingMorph = morphEditingAnimId === STAGING_MORPH_ID;

  const isEditing =
    editingShapeId === selectedObject?.id ||
    toolMode === 'edit-shape' ||
    morphAnim != null ||
    isEditingStagingMorph;
  const isDrawing = toolMode === 'draw-shape' && !morphEditingAnimId;
  const isActive = (isDrawing || isEditing) && selectedObject?.type === 'shape';

  return { selectedObject, morphAnim, isEditingStagingMorph, isEditing, isDrawing, isActive };
};

/**
 * True while the path editor owns pointer interaction on the canvas.
 * Scene objects must stop listening in that case, so dragging anchors/bezier
 * handles over them never drags the object underneath — which is what makes
 * tracing a path along existing artwork possible.
 */
export const useIsShapePathEditing = (): boolean => useShapeEditingTarget().isActive;

export const ShapePathEditor = ({ stageScale = 1 }: { stageScale?: number }) => {
  const setToolMode = useEditorStore((s) => s.setToolMode);
  const setEditingShapeId = useEditorStore((s) => s.setEditingShapeId);
  const mouseStagePos = useEditorStore((s) => s.mouseStagePos);
  const activePathIndex = useEditorStore((s) => s.activePathIndex);
  const setActivePathIndex = useEditorStore((s) => s.setActivePathIndex);
  const setActiveShapePointIndex = useEditorStore((s) => s.setActiveShapePointIndex);
  const selectedShapePointIndices = useEditorStore((s) => s.selectedShapePointIndices);
  const toggleShapePointSelection = useEditorStore((s) => s.toggleShapePointSelection);
  const morphEditingAnimId = useEditorStore((s) => s.morphEditingAnimId);
  const setSnapGuides = useEditorStore((s) => s.setSnapGuides);
  const clearSnapGuides = useEditorStore((s) => s.clearSnapGuides);

  const animations = useRuntimeStore((s) => s.animations);
  const objects = useRuntimeStore((s) => s.objects);

  const projectSettings = useProjectStore((s) => s.projectSettings);

  const [hoveredNode, setHoveredNode] = useState<{ pathIdx: number; ptIdx: number } | null>(null);

  const stagedPaths = useEditorStore((s) => s.stagedProps.paths);

  const { selectedObject, morphAnim, isEditingStagingMorph, isDrawing, isEditing, isActive } =
    useShapeEditingTarget();

  // Declared above the early return below: every hook this component calls must
  // run on every render, or React sees the hook count change when the editor
  // activates and throws "Rendered more hooks than during the previous render".
  const dragStartPointsRef = useRef<ShapePoint[]>([]);
  const multiDragStartRef = useRef<{ indices: number[]; startPositions: { x: number; y: number }[] }>({ indices: [], startPositions: [] });
  // Path state as it stood when the current drag began, so the whole gesture
  // collapses into one undo step instead of one per pointer move.
  const gestureStartRef = useRef<{ paths: ShapePath[] | undefined; pathPoints: ShapePoint[] | undefined } | null>(null);
  /** Animation fields a morph-target drag is about to mutate, snapshotted on press. */
  const morphGestureRef = useRef<{ animId: string; previous: Partial<Animation> } | null>(null);
  /**
   * Set when Escape abandons a drag, cleared when the next one starts.
   *
   * The commit handlers have to see it. Escape reaches `EditorLayer`, which
   * clears the selection, which unmounts this component — and react-konva
   * destroys a node before detaching its handlers, so Konva's own `destroy` ->
   * `stopDrag` fires `dragend` synchronously into a handler that is still
   * attached. Without this latch, Escape *committed* the drag it was meant to
   * abandon, which is worse than not handling Escape at all.
   */
  const dragCancelledRef = useRef(false);
  /** The sub-path a base-shape drag is moving, and the points it started from. */
  const subPathDragRef = useRef<number | null>(null);

  /**
   * Escape abandons a drag and puts the outline back.
   *
   * The gesture writes to the runtime on every pointer move and records its one
   * command on release, so a drag that is interrupted leaves the runtime holding
   * geometry no command describes. Restoring the start snapshot is the same
   * move `endPathGesture` makes, minus the command.
   */
  useEscapeClaim('gesture', () => {
    // Declared above the early return with the other hooks, so it needs
    // its own test for a target rather than relying on that return.
    const target = useEditorStore.getState().editingShapeId
        || useEditorStore.getState().selectedIds[0];
    if (!target) return false;

    const runtimeState = useRuntimeStore.getState();

    // A whole-sub-path drag keeps its own snapshot rather than the shared one,
    // so it needs restoring on its own terms.
    const draggedPath = subPathDragRef.current;
    const draggedFrom = dragStartPointsRef.current;
    if (draggedPath !== null && draggedFrom.length > 0) {
      dragCancelledRef.current = true;
      subPathDragRef.current = null;

      const live = runtimeState.runtime?.getObject(target);
      if (live) {
        const restored = [...getShapePaths(live.props)];
        restored[draggedPath] = { ...restored[draggedPath], pathPoints: draggedFrom };
        runtimeState.runtime?.update(
          live,
          { paths: restored, pathPoints: restored[0]?.pathPoints || [] },
          true,
        );
        runtimeState.refreshObjects();
      }
      clearSnapGuides();
      return true;
    }

    const morphGesture = morphGestureRef.current;
    if (morphGesture) {
      morphGestureRef.current = null;
      // Straight back into the runtime, no command: the drag never happened
      // as far as history is concerned.
      const runtime = useRuntimeStore.getState().runtime;
      runtime?.updateAnimation(morphGesture.animId, morphGesture.previous);
      useRuntimeStore.getState().refreshAnimations();
      clearSnapGuides();
      return true;
    }

    const start = gestureStartRef.current;
    if (!start) return false;
    gestureStartRef.current = null;
    dragCancelledRef.current = true;

    const runtime = useRuntimeStore.getState().runtime;
    const liveObj = runtime?.getObject(target);
    if (liveObj) {
      runtime?.update(liveObj, { paths: start.paths, pathPoints: start.pathPoints }, true);
      useRuntimeStore.getState().refreshObjects();
    }
    clearSnapGuides();
    return true;
  });

  if (!isActive || !selectedObject || selectedObject.type !== 'shape') return null;

  // The handles are placed through the affine ancestor chain, which cannot carry
  // a tilt. Under a tilted group they would sit a whole projection away from the
  // curve they edit, and a handle that misses the curve is worse than none.
  if (hasTiltedAncestor(objects, selectedObject.id)) return null;

  const allPaths: ShapePath[] = morphEditingAnimId
    ? getMorphTargetPaths(selectedObject, morphEditingAnimId, stagedPaths, animations)
    : getShapePaths(selectedObject.props);

  const safeActivePathIdx = Math.max(0, Math.min(activePathIndex, allPaths.length - 1));
  const activePath = allPaths[safeActivePathIdx] || allPaths[0];

  const points: ShapePoint[] = activePath.pathPoints || [];

  const isClosed = activePath.closed !== false;
  // Handles have to travel with the outline, which is drawn through the
  // object's position, scale and rotation — and through every group above it.
  //
  // This overlay is not inside the object's group node; it lives in a layer of
  // its own above the scene, so nothing composes the ancestor transform for it.
  // Reading only the object's own placement put every handle, every hit-test
  // and every dropped point at the position the shape held before its group was
  // last moved — and `shapeStageToLocal` then inverted that same wrong map on
  // the way back, so the geometry written to the document was wrong too.
  /**
   * The map between this shape's path coordinates and the scene.
   *
   * Shared with the canvas layer, which commits the points a click adds while
   * this draws the preview for them. They had a copy each and the copies
   * disagreed, so the rubber-band promised a place the click did not deliver.
   */
  const space = shapeSpace(objects, selectedObject.id, selectedObject.props);
  // What a local unit measures on the stage, groups included. Grab distances
  // are quoted in screen pixels and converted through this.
  const objScale = space.unitScale;

  // Inverse of the stage zoom: sizes multiplied by this stay constant in screen pixels.
  const hs = 1 / (stageScale || 1);

  const getLatestPaths = (): ShapePath[] => {
    const liveObj = useRuntimeStore.getState().objects.find((o) => o.id === selectedObject.id) || selectedObject;
    const morphAnimId = useEditorStore.getState().morphEditingAnimId;
    const stagedPaths = useEditorStore.getState().stagedProps.paths;
    const animations = useRuntimeStore.getState().animations;
    return morphAnimId
      ? getMorphTargetPaths(liveObj, morphAnimId, stagedPaths, animations)
      : getShapePaths(liveObj.props);
  };

  /**
   * Replaces the active sub-path's points.
   *
   * A drag arrives as a stream of pointer moves. Recording each one as its own
   * command buried the user's real history under hundreds of sub-pixel steps
   * and made undo useless, so a move made during a gesture is written straight
   * to the runtime and the whole gesture is committed once, on release.
   */
  const updateActivePathPoints = (newPoints: ShapePoint[], transient = false) => {
    const currentPaths = getLatestPaths();
    const currentActiveIdx = Math.max(0, Math.min(useEditorStore.getState().activePathIndex, currentPaths.length - 1));
    const targetPath = currentPaths[currentActiveIdx] || currentPaths[0];

    const updatedPaths = [...currentPaths];
    updatedPaths[currentActiveIdx] = {
      ...targetPath,
      pathPoints: newPoints,
    };

    if (morphEditingAnimId) {
      updateMorphTargetPaths(selectedObject, morphEditingAnimId, updatedPaths, { transient });
      return;
    }

    const newProps = { paths: updatedPaths, pathPoints: updatedPaths[0]?.pathPoints || [] };

    if (transient) {
      const runtime = useRuntimeStore.getState().runtime;
      const liveObj = runtime?.getObject(selectedObject.id);
      if (liveObj) {
        runtime?.update(liveObj, newProps);
        useRuntimeStore.getState().refreshObjects();
      }
      return;
    }

    const prevProps = { paths: selectedObject.props.paths, pathPoints: selectedObject.props.pathPoints };
    const cmd = new UpdatePropertyCommand(selectedObject.id, prevProps, newProps, { coalesce: false });
    useHistoryStore.getState().executeCommand(cmd);
  };

  /**
   * Records a finished morph-target drag as one undo entry. The runtime already
   * holds the landed paths, so the command only carries the snapshot taken on
   * press.
   */
  const commitMorphGesture = (animId: string, previous: Partial<Animation>) => {
    const anim = useRuntimeStore.getState().animations.find(a => a.id === animId);
    if (!anim) return;
    const landed: Partial<Animation> = {
      to: anim.to ? { ...anim.to } : undefined,
    };
    if (JSON.stringify(landed) === JSON.stringify(previous)) return;
    useHistoryStore.getState().executeCommand(
      new UpdateAnimationCommand(animId, landed, { coalesce: false, previousState: previous })
    );
  };

  /** Snapshots the path state a drag is about to start mutating. */
  const beginPathGesture = () => {
    // A new gesture is never the cancelled one, and a latch left set would make
    // the next release commit nothing.
    dragCancelledRef.current = false;
    if (morphEditingAnimId) {
      // The staged morph has not been committed to anything yet, so it has no
      // history of its own; only an existing animation needs an undo entry.
      const anim = morphEditingAnimId === STAGING_MORPH_ID
        ? undefined
        : useRuntimeStore.getState().animations.find(a => a.id === morphEditingAnimId);
      morphGestureRef.current = anim
        ? {
          animId: anim.id,
          previous: {
            to: anim.to ? { ...anim.to } : undefined,
          },
        }
        : null;
      return;
    }
    const liveObj = useRuntimeStore.getState().objects.find(o => o.id === selectedObject.id) || selectedObject;
    gestureStartRef.current = {
      paths: liveObj.props.paths,
      pathPoints: liveObj.props.pathPoints,
    };
  };

  /**
   * Turns everything a drag changed into a single undo step.
   *
   * The runtime already holds the final state, so the command only has to carry
   * the snapshot taken at the start; executing it is a no-op against what is on
   * screen and leaves exactly one entry behind.
   */
  const endPathGesture = () => {
    if (dragCancelledRef.current) {
      dragCancelledRef.current = false;
      morphGestureRef.current = null;
      gestureStartRef.current = null;
      return;
    }

    const morphGesture = morphGestureRef.current;
    morphGestureRef.current = null;
    if (morphGesture) {
      commitMorphGesture(morphGesture.animId, morphGesture.previous);
      return;
    }

    const start = gestureStartRef.current;
    gestureStartRef.current = null;
    if (!start) return;

    const liveObj = useRuntimeStore.getState().objects.find(o => o.id === selectedObject.id);
    if (!liveObj) return;

    const newProps = { paths: liveObj.props.paths, pathPoints: liveObj.props.pathPoints };
    if (JSON.stringify(newProps.paths) === JSON.stringify(start.paths)) return;

    const cmd = new UpdatePropertyCommand(selectedObject.id, start, newProps, { coalesce: false });
    useHistoryStore.getState().executeCommand(cmd);
  };

  // Cursor in the shape's own space, through the same map the outline is drawn
  // with — so what is under the pointer is what the click will edit.
  const mouseLocal = mouseStagePos ? space.toLocal(mouseStagePos) : null;
  const mouseLocalX = mouseLocal ? mouseLocal.x : null;
  const mouseLocalY = mouseLocal ? mouseLocal.y : null;

  // Grab distances are quoted in screen pixels and converted into the shape's
  // space, so a handle is no harder to catch at 4x zoom than at 0.25x, and no
  // easier on a shape that happens to be scaled up.
  const localPerScreenPx = hs / objScale;

  // Initial Point (P0) snapping in drawing mode for active path
  const p0 = points[0];
  const distToStart =
    isDrawing && p0 && mouseLocalX !== null && mouseLocalY !== null
      ? Math.hypot(mouseLocalX - p0.x, mouseLocalY - p0.y)
      : Infinity;
  const isSnappingToStart = isDrawing && points.length >= 3 && distToStart < CLOSE_PATH_RADIUS_PX * localPerScreenPx;

  // Segment proximity detection for adding new points on hover on active path
  let closestResult = null;
  if (isEditing && !isDrawing && !morphEditingAnimId && mouseLocalX !== null && mouseLocalY !== null) {
    const rawResult = getClosestPointOnShapePath(
      points, isClosed, mouseLocalX, mouseLocalY, SEGMENT_HOVER_PX * localPerScreenPx
    );
    if (rawResult) {
      const nearAnchor = points.some(
        (p) => Math.hypot(p.x - rawResult.point.x, p.y - rawResult.point.y) < ANCHOR_EXCLUSION_PX * localPerScreenPx
      );
      if (!nearAnchor) {
        closestResult = rawResult;
      }
    }
  }

  const { width: STAGE_WIDTH, height: STAGE_HEIGHT } = sceneDimensions(useActiveScene());

  const getCurrentActivePoints = (): ShapePoint[] => {
    const paths = getLatestPaths();
    const idx = Math.max(0, Math.min(useEditorStore.getState().activePathIndex, paths.length - 1));
    return paths[idx]?.pathPoints || [];
  };

  const absPoint = (p: { x: number; y: number }) => space.toScene(p);
  const localPoint = (p: { x: number; y: number }) => space.toLocal(p);
  /**
   * A path point with its anchor and tangents carried into scene space.
   *
   * The tangents stay offsets — relative to the *mapped* anchor — because that
   * is what `pointsToSVGPath` expects of them.
   */
  const toScenePoint = (pt: ShapePoint): ShapePoint => {
    const anchor = absPoint(pt);
    const offset = (cp: { x: number; y: number } | undefined) => {
      if (!cp) return undefined;
      const reached = absPoint({ x: pt.x + cp.x, y: pt.y + cp.y });
      return { x: reached.x - anchor.x, y: reached.y - anchor.y };
    };
    return { ...pt, x: anchor.x, y: anchor.y, cp1: offset(pt.cp1), cp2: offset(pt.cp2) };
  };

  /** A scene displacement in the shape's own units. Affine, so this is exact. */
  const localDeltaOf = (from: { x: number; y: number }, to: { x: number; y: number }) => {
    const a = localPoint(from);
    const b = localPoint(to);
    return { x: b.x - a.x, y: b.y - a.y };
  };

  /**
   * Snaps a point-like handle (anchor or bezier tangent) against the canvas,
   * the supplied sibling points and every other object on the stage.
   */
  const snapHandle = (rawX: number, rawY: number, refPoints: { x: number; y: number }[]) => {
    const { snappedX, snappedY, guides } = getSnapResults(
      rawX,
      rawY,
      0,
      0,
      STAGE_WIDTH,
      STAGE_HEIGHT,
      refPoints,
      getSnapBoxes([selectedObject.id]),
      false
    );

    if (projectSettings.showSnapGuides) {
      setSnapGuides(guides);
    }

    return { snappedX, snappedY };
  };

  const handleAnchorDragStart = (index: number) => {
    const activePts = getCurrentActivePoints();
    const selected = useEditorStore.getState().selectedShapePointIndices;
    // If the dragged point is part of multi-selection, move all selected points
    const indices = selected.includes(index) && selected.length > 1 ? selected : [index];
    multiDragStartRef.current = {
      indices,
      startPositions: indices.map(i => ({ x: activePts[i]?.x ?? 0, y: activePts[i]?.y ?? 0 })),
    };
    beginPathGesture();
  };

  const handleAnchorDragMove = (index: number, e: Konva.KonvaEventObject<DragEvent>) => {
    const rawPos = e.target.position();
    const activePts = getCurrentActivePoints();
    const { indices, startPositions } = multiDragStartRef.current;

    // Snapping happens in stage space, where the guides live; the result is
    // mapped back through the object's rotation and scale to become a point.
    const otherRefPoints = activePts.filter((_, i) => !indices.includes(i)).map(absPoint);
    const { snappedX, snappedY } = snapHandle(rawPos.x, rawPos.y, otherRefPoints);
    e.target.x(snappedX);
    e.target.y(snappedY);

    const draggedStartIdx = indices.indexOf(index);
    if (draggedStartIdx < 0) return;

    // Unrounded, deliberately. `snapHandle` has just returned an exact stage
    // coordinate on a guide, and rounding its *local* pre-image throws that
    // away — by an amount that scales inversely with the object: at scale 0.1
    // an anchor moved in ten-pixel steps, and at scale 10 a drag under half a
    // local unit rounded to nothing and the handle would not move at all.
    const dropped = localPoint({ x: snappedX, y: snappedY });

    const dx = dropped.x - startPositions[draggedStartIdx].x;
    const dy = dropped.y - startPositions[draggedStartIdx].y;

    const newPoints = [...activePts];
    for (let i = 0; i < indices.length; i++) {
      const ptIdx = indices[i];
      const pt = newPoints[ptIdx];
      if (pt) {
        if (ptIdx === index) {
          newPoints[ptIdx] = { ...pt, x: dropped.x, y: dropped.y };
        } else {
          newPoints[ptIdx] = { ...pt, x: startPositions[i].x + dx, y: startPositions[i].y + dy };
        }
      }
    }
    updateActivePathPoints(newPoints, true);
  };

  const handleDragEnd = () => {
    clearSnapGuides();
    endPathGesture();
  };

  /**
   * Moves one bezier tangent of a point.
   *
   * Control points are offsets from their anchor, so the dragged stage position
   * is reduced to a stage-space displacement first and only then mapped back
   * through the object's rotation and scale.
   *
   * The two tangents move in sync, as a pen tool's smooth point does: the
   * opposite handle mirrors the one being dragged, which is what keeps the
   * curve through the anchor tangent-continuous instead of folding it into a
   * kink. Pulling one handle out of an anchor that had none pulls the other
   * out with it. Holding Alt breaks the pair for the drag — the one gesture
   * by which a deliberate corner is made — and that one handle moves alone.
   */
  const dragControlPoint = (
    which: 'cp1' | 'cp2',
    index: number,
    e: Konva.KonvaEventObject<DragEvent>
  ) => {
    const handlePos = e.target.position();
    const activePts = getCurrentActivePoints();
    const newPoints = [...activePts];
    const pt = newPoints[index];
    if (!pt) return;
    const anchorAbs = absPoint(pt);

    // Anchors are references too, so a handle can be pulled dead flat off its own vertex
    const { snappedX, snappedY } = snapHandle(handlePos.x, handlePos.y, activePts.map(absPoint));
    e.target.x(snappedX);
    e.target.y(snappedY);

    const localDelta = localDeltaOf(anchorAbs, { x: snappedX, y: snappedY });

    newPoints[index] = {
      ...pt,
      // Unrounded for the same reason as the anchor above: the snapped stage
      // position is exact, and the local pre-image of it is what gets stored.
      [which]: { x: localDelta.x, y: localDelta.y },
    };

    if (!e.evt?.altKey) {
      const opposite = which === 'cp1' ? 'cp2' : 'cp1';
      newPoints[index] = { ...newPoints[index], [opposite]: { x: -localDelta.x, y: -localDelta.y } };
    }

    updateActivePathPoints(newPoints, true);
  };

  const handleCp1DragMove = (index: number, e: Konva.KonvaEventObject<DragEvent>) =>
    dragControlPoint('cp1', index, e);

  const handleCp2DragMove = (index: number, e: Konva.KonvaEventObject<DragEvent>) =>
    dragControlPoint('cp2', index, e);

  const handleAnchorDoubleClick = (index: number) => {
    const activePts = getCurrentActivePoints();
    const newPoints = [...activePts];
    const pt = newPoints[index];
    if (!pt) return;
    const hasHandles = (pt.cp1 && (pt.cp1.x !== 0 || pt.cp1.y !== 0)) || (pt.cp2 && (pt.cp2.x !== 0 || pt.cp2.y !== 0));

    if (hasHandles) {
      newPoints[index] = { ...pt, cp1: undefined, cp2: undefined };
    } else {
      newPoints[index] = {
        ...pt,
        cp1: { x: -35, y: 0 },
        cp2: { x: 35, y: 0 },
      };
    }
    updateActivePathPoints(newPoints);
  };

  /**
   * Adds an anchor where the cursor met the outline.
   *
   * The curve is *split* rather than interrupted: `splitSegmentAt` rebuilds the
   * two handles either side so the shape does not move at the moment of the
   * click. This is the only insert that can add an anchor to a curve in place —
   * an earlier alt variant dropped the anchor on the sampled point and left the
   * neighbours' handles alone, but a segment is shaped by its end anchors, so
   * the handle built to reach the original far anchor now overshot the new
   * point and the half beyond it collapsed to a straight line. The outline
   * tore instead of gaining an anchor, which is why the gesture read as dead.
   *
   * The curve still bends where Alt is wanted: the split's collinear handles
   * drag independently with Alt held, per the mirror rule on the handle drag.
   */
  const handleSegmentPreviewClick = (e: Konva.KonvaEventObject<MouseEvent>) => {
    e.cancelBubble = true;
    if (!closestResult) return;

    const { segmentIndex, t } = closestResult;
    const updated = splitSegmentAt(points, segmentIndex, t, isClosed, pathElementId('pt'));
    if (!updated) return;
    updateActivePathPoints(updated);
    setActiveShapePointIndex(segmentIndex + 1);
  };

  const handleInitialPointClick = (e: Konva.KonvaEventObject<MouseEvent>) => {
    e.cancelBubble = true;
    if (isDrawing && points.length >= 3) {
      const updatedPaths = [...allPaths];
      updatedPaths[safeActivePathIdx] = { ...activePath, closed: true };
      const prevProps = { paths: selectedObject.props.paths, closed: selectedObject.props.closed };
      const newProps = { paths: updatedPaths, closed: updatedPaths[0].closed };
      const cmd = new UpdatePropertyCommand(selectedObject.id, prevProps, newProps, DISCRETE_EDIT);
      useHistoryStore.getState().executeCommand(cmd);
      setToolMode('select');
      setEditingShapeId(null);
    }
  };

  const isMorphActive = morphAnim != null || isEditingStagingMorph;
  const primaryColor = isMorphActive ? '#ec4899' : '#7c3aed';
  const accentColor = isMorphActive ? '#f472b6' : '#a855f7';
  const lastPt = points[points.length - 1];

  const handleSubPathDragStart = (pIdx: number, e: Konva.KonvaEventObject<DragEvent>) => {
    e.cancelBubble = true;
    if (pIdx !== safeActivePathIdx) {
      setActivePathIndex(pIdx);
    }
    const targetPathObj = allPaths[pIdx];
    const targetPts = pIdx === safeActivePathIdx ? points : (targetPathObj?.pathPoints || []);
    dragStartPointsRef.current = targetPts.map(pt => ({
      ...pt,
      cp1: pt.cp1 ? { ...pt.cp1 } : undefined,
      cp2: pt.cp2 ? { ...pt.cp2 } : undefined,
    }));
    dragCancelledRef.current = false;
    subPathDragRef.current = pIdx;
    // A base-shape drag records itself from `dragStartPointsRef` below; only the
    // morph case needs the shared gesture snapshot.
    if (morphEditingAnimId) beginPathGesture();
  };

  const handleSubPathDragMove = (pIdx: number, e: Konva.KonvaEventObject<DragEvent>) => {
    e.cancelBubble = true;
    // The outline is drawn in scene space at the origin, so the node's own
    // position is the displacement.
    const rawDx = e.target.x();
    const rawDy = e.target.y();

    // Reset immediately so Konva's offset does not double with the point updates.
    e.target.position({ x: 0, y: 0 });

    if (rawDx === 0 && rawDy === 0) return;

    const initialPts = dragStartPointsRef.current;
    if (!initialPts || initialPts.length === 0) return;

    // A whole sub-path moves like an object, so it snaps by its bounding box.
    // Through the same map every handle uses: this had the placement maths
    // written out again by hand, which meant a second copy to keep in step with
    // the first — and it was not in step, because it knew nothing about groups.
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    initialPts.forEach((pt) => {
      const { x: ax, y: ay } = absPoint(pt);
      minX = Math.min(minX, ax);
      maxX = Math.max(maxX, ax);
      minY = Math.min(minY, ay);
      maxY = Math.max(maxY, ay);
    });
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;

    const snapped = getSnapResults(
      centerX + rawDx,
      centerY + rawDy,
      (maxX - minX) / 2,
      (maxY - minY) / 2,
      STAGE_WIDTH,
      STAGE_HEIGHT,
      [],
      getSnapBoxes([selectedObject.id]),
      true
    );

    if (projectSettings.showSnapGuides) {
      setSnapGuides(snapped.guides);
    }

    const dx = snapped.snappedX - centerX;
    const dy = snapped.snappedY - centerY;

    // Unrounded, and through the shared inverse. Each gesture used to round
    // against its own start, so a run of small sub-path drags accumulated up to
    // half a local unit of error each against where the pointer actually was.
    const localDelta = localDeltaOf({ x: centerX, y: centerY }, { x: centerX + dx, y: centerY + dy });
    const localDx = localDelta.x;
    const localDy = localDelta.y;

    const movedPoints = initialPts.map(pt => ({
      ...pt,
      x: pt.x + localDx,
      y: pt.y + localDy,
    }));

    const currentPaths = getLatestPaths();
    const updatedPaths = [...currentPaths];
    updatedPaths[pIdx] = { ...updatedPaths[pIdx], pathPoints: movedPoints };

    if (morphEditingAnimId) {
      updateMorphTargetPaths(selectedObject, morphEditingAnimId, updatedPaths, { transient: true });
      return;
    }

    const newProps = { paths: updatedPaths, pathPoints: updatedPaths[0]?.pathPoints || [] };

    const runtime = useRuntimeStore.getState().runtime;
    const obj = runtime?.getObject(selectedObject.id);
    if (obj) {
      runtime?.update(obj, newProps);
      useRuntimeStore.getState().refreshObjects();
    }
  };

  const handleSubPathDragEnd = (pIdx: number, e: Konva.KonvaEventObject<DragEvent>) => {
    e.cancelBubble = true;
    clearSnapGuides();
    e.target.position({ x: 0, y: 0 });

    // Escape has already put the outline back. Konva fires this synchronously
    // out of its own `destroy`, so without the latch the abandoned drag would be
    // committed here as though it had been released.
    if (dragCancelledRef.current) {
      dragCancelledRef.current = false;
      dragStartPointsRef.current = [];
      subPathDragRef.current = null;
      return;
    }
    subPathDragRef.current = null;

    if (morphEditingAnimId) {
      // A morph target lives on the animation, not the object, so the shared
      // gesture commit is the one that knows how to record it.
      endPathGesture();
      dragStartPointsRef.current = [];
      return;
    }

    const initialPts = dragStartPointsRef.current;
    if (initialPts && initialPts.length > 0) {
      const liveObj = useRuntimeStore.getState().objects.find((o) => o.id === selectedObject.id) || selectedObject;
      const currentPaths = getShapePaths(liveObj.props);
      const currentPts = currentPaths[pIdx]?.pathPoints || [];

      const hasMoved = currentPts.some((pt, i) => {
        const init = initialPts[i];
        return !init || pt.x !== init.x || pt.y !== init.y;
      });

      if (hasMoved) {
        const prevPaths = [...currentPaths];
        prevPaths[pIdx] = { ...prevPaths[pIdx], pathPoints: initialPts };
        const prevProps = { paths: prevPaths, pathPoints: prevPaths[0].pathPoints };
        const newProps = { paths: currentPaths, pathPoints: currentPaths[0].pathPoints };
        const cmd = new UpdatePropertyCommand(selectedObject.id, prevProps, newProps, DISCRETE_EDIT);
        useHistoryStore.getState().executeCommand(cmd);
      }
    }
    dragStartPointsRef.current = [];
  };

  return (
    <Group>
      {allPaths.map((pathObj, pIdx) => {
        const pathPts = pIdx === safeActivePathIdx ? points : pathObj.pathPoints;
        // Drawn in scene space rather than placed by node attributes. A single
        // `scaleX`/`scaleY`/`rotation` can only express a similarity, so inside
        // a group scaled unevenly the outline sat away from the artwork it was
        // tracing. Mapping the points is exact for any affine chain — and it
        // leaves the node untransformed, so the stroke and the grab band are
        // the widths they are asked for without a compensating divisor.
        const d = pointsToSVGPath(pathPts.map(toScenePoint), pathObj.closed !== false);
        if (!d) return null;
        const isActivePath = pIdx === safeActivePathIdx;
        const isClosedPath = pathObj.closed !== false;
        return (
          <KonvaPath
            key={pathObj.id || `path-outline-${pIdx}`}
            data={d}
            x={0}
            y={0}
            stroke={isActivePath ? primaryColor : '#94a3b8'}
            strokeWidth={(isActivePath ? 2.5 : 1.5) * hs}
            hitStrokeWidth={16 * hs}
            fill={isClosedPath ? (isActivePath ? 'rgba(124, 58, 237, 0.12)' : 'rgba(148, 163, 184, 0.08)') : undefined}
            listening={true}
            draggable={true}
            onClick={(e) => {
              e.cancelBubble = true;
              if (!isActivePath) setActivePathIndex(pIdx);
            }}
            onDragStart={(e) => handleSubPathDragStart(pIdx, e)}
            onDragMove={(e) => handleSubPathDragMove(pIdx, e)}
            onDragEnd={(e) => handleSubPathDragEnd(pIdx, e)}
            onMouseEnter={(e) => {
              const stage = e.target.getStage();
              if (stage) stage.container().style.cursor = 'move';
            }}
            onMouseLeave={(e) => {
              const stage = e.target.getStage();
              if (stage) stage.container().style.cursor = 'default';
            }}
          />
        );
      })}

      {isDrawing && lastPt && mouseLocalX !== null && mouseLocalY !== null && (
        <Line
          points={[
            // Through the placement map, like every anchor circle below. These
            // three previews added the object's position and stopped, so on a
            // rotated or scaled shape they drew where the curve is not — and
            // the insertion they were previewing used the correct point, so the
            // preview and its effect described different places.
            absPoint(lastPt).x,
            absPoint(lastPt).y,
            isSnappingToStart && p0 ? absPoint(p0).x : mouseStagePos!.x,
            isSnappingToStart && p0 ? absPoint(p0).y : mouseStagePos!.y,
          ]}
          stroke={accentColor}
          strokeWidth={1.5 * hs}
          opacity={0.85}
          listening={false}
        />
      )}

      {isSnappingToStart && p0 && (
        <Circle
          x={absPoint(p0).x}
          y={absPoint(p0).y}
          radius={CLOSE_RING_RADIUS_PX * hs}
          fill={`${primaryColor}33`}
          stroke={primaryColor}
          strokeWidth={HANDLE_STROKE_PX * hs}
          onClick={handleInitialPointClick}
          cursor="pointer"
        />
      )}

      {closestResult && (
        <Circle
          x={absPoint(closestResult.point).x}
          y={absPoint(closestResult.point).y}
          radius={INDICATOR_RADIUS_PX * hs}
          fill={primaryColor}
          stroke="#ffffff"
          strokeWidth={INDICATOR_STROKE_PX * hs}
          onClick={handleSegmentPreviewClick}
          cursor="copy"
        />
      )}

      {allPaths.map((pathObj, pIdx) => {
        const isActivePath = pIdx === safeActivePathIdx;
        const pathPts = isActivePath ? points : pathObj.pathPoints || [];

        return (
          <Group key={pathObj.id || `path-nodes-${pIdx}`}>
            {pathPts.map((pt, idx) => {
              const anchorAbs = absPoint(pt);
              const absX = anchorAbs.x;
              const absY = anchorAbs.y;
              const isLast = idx === pathPts.length - 1;
              const isSelected = isActivePath && selectedShapePointIndices.includes(idx);
              const isHovered = hoveredNode?.pathIdx === pIdx && hoveredNode?.ptIdx === idx;

              const hasCp1 = isActivePath && pt.cp1 && (pt.cp1.x !== 0 || pt.cp1.y !== 0);
              const hasCp2 = isActivePath && pt.cp2 && (pt.cp2.x !== 0 || pt.cp2.y !== 0);

              // A tangent is an offset from its anchor, so it is mapped as
              // the point it reaches rather than as a displacement — both maps
              // are affine, so the two agree, and this one needs no separate
              // delta form that could fall behind the chain above.
              const cp1Abs = absPoint({ x: pt.x + (pt.cp1?.x || 0), y: pt.y + (pt.cp1?.y || 0) });
              const cp2Abs = absPoint({ x: pt.x + (pt.cp2?.x || 0), y: pt.y + (pt.cp2?.y || 0) });

              const cp1AbsX = cp1Abs.x;
              const cp1AbsY = cp1Abs.y;

              const cp2AbsX = cp2Abs.x;
              const cp2AbsY = cp2Abs.y;

              return (
                <Group key={pt.id || `pt-${pIdx}-${idx}`}>
                  {hasCp1 && (
                    <>
                      <Line
                        points={[absX, absY, cp1AbsX, cp1AbsY]}
                        stroke={accentColor}
                        strokeWidth={1.5 * hs}
                        dash={[3 * hs, 3 * hs]}
                        listening={false}
                      />
                      <Circle
                        x={cp1AbsX}
                        y={cp1AbsY}
                        radius={CONTROL_RADIUS_PX * hs}
                        fill={accentColor}
                        stroke="#ffffff"
                        strokeWidth={CONTROL_STROKE_PX * hs}
                        draggable
                        onDragStart={beginPathGesture}
                        onDragMove={(e) => handleCp1DragMove(idx, e)}
                        onDragEnd={handleDragEnd}
                        cursor="pointer"
                      />
                    </>
                  )}

                  {hasCp2 && (
                    <>
                      <Line
                        points={[absX, absY, cp2AbsX, cp2AbsY]}
                        stroke={accentColor}
                        strokeWidth={1.5 * hs}
                        dash={[3 * hs, 3 * hs]}
                        listening={false}
                      />
                      <Circle
                        x={cp2AbsX}
                        y={cp2AbsY}
                        radius={CONTROL_RADIUS_PX * hs}
                        fill={accentColor}
                        stroke="#ffffff"
                        strokeWidth={CONTROL_STROKE_PX * hs}
                        draggable
                        onDragStart={beginPathGesture}
                        onDragMove={(e) => handleCp2DragMove(idx, e)}
                        onDragEnd={handleDragEnd}
                        cursor="pointer"
                      />
                    </>
                  )}

                  <Circle
                    x={absX}
                    y={absY}
                    radius={(isSelected || isHovered
                      ? HANDLE_EMPHASIS_RADIUS_PX
                      : isActivePath
                        ? HANDLE_RADIUS_PX
                        : INDICATOR_RADIUS_PX) * hs}
                    fill={
                      isActivePath
                        ? isLast && isDrawing
                          ? primaryColor
                          : isSelected
                          ? primaryColor
                          : '#ffffff'
                        : '#94a3b8'
                    }
                    stroke={isActivePath ? primaryColor : '#475569'}
                    strokeWidth={(isActivePath ? HANDLE_STROKE_PX : INDICATOR_STROKE_PX) * hs}
                    draggable={true}
                    onDragStart={() => {
                      useEditorStore.getState().selectObject(selectedObject.id, false);
                      if (!isActivePath) setActivePathIndex(pIdx);
                      handleAnchorDragStart(idx);
                    }}
                    onDragMove={(e) => handleAnchorDragMove(idx, e)}
                    onDragEnd={handleDragEnd}
                    onClick={(e) => {
                      e.cancelBubble = true;
                      useEditorStore.getState().selectObject(selectedObject.id, false);
                      setActivePathIndex(pIdx);
                      const isShiftClick = Boolean(e.evt?.shiftKey);
                      if (isShiftClick && isActivePath) {
                        toggleShapePointSelection(idx);
                      } else {
                        setActiveShapePointIndex(idx);
                      }
                      if (idx === 0 && isActivePath && !isShiftClick) handleInitialPointClick(e);
                    }}
                    onDblClick={(e) => {
                      e.cancelBubble = true;
                      if (isActivePath) handleAnchorDoubleClick(idx);
                    }}
                    onMouseEnter={() => setHoveredNode({ pathIdx: pIdx, ptIdx: idx })}
                    onMouseLeave={() => setHoveredNode(null)}
                    cursor="pointer"
                  />
                </Group>
              );
            })}
          </Group>
        );
      })}
    </Group>
  );
};
