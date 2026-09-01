/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { listen } from '@tauri-apps/api/event';
import { isLockedInTree } from '@/lib/scene/objectHierarchy';
import { Stage, Layer, Line, Rect, Group } from 'react-konva';
import Konva from 'konva';
import type Runtime from '@/engine/Runtime';
import { EditorSyncManager } from '@/engine/EditorSyncManager';
import { EditorObject } from './EditorObject';
import { TransformControls } from './TransformControls';
import { AddObjectCommand } from '@/engine/commands/AddObjectCommand';
import { UpdatePropertyCommand } from '@/engine/commands/UpdatePropertyCommand';
import { useHistoryStore } from '@/stores/historyStore';
import { useEditorStore } from '@/stores/editorStore';
import { showContextMenu } from '../shell/ContextMenu';
import { useEditContextProps } from '@/hooks/useEditContext';
import { isTextEntryTarget } from '@/lib/interaction/editRouting';
import { useRuntimeStore, useActiveScene } from '@/stores/runtimeStore';
import { useProjectStore } from '@/stores/projectStore';
import { useTimelineStore } from '@/stores/timelineStore';
import { DEFAULT_STAGE_WIDTH, DEFAULT_STAGE_HEIGHT, SCENE_BORDER_NAME,
    DEFAULT_BACKGROUND_COLOR,
    CANVAS_MIN_ZOOM, CANVAS_MAX_ZOOM } from '@/lib/core/constants';
import { useViewportStore } from '@/stores/viewportStore';
import { viewportCenter, viewportPosition } from '@/lib/spatial/viewport';
import type { ProjectView } from '@/types/project';
import { clamp, cn } from '@/lib/core/utils';
import { moveHeadingAt, toCubic } from '@/lib/animation/pathInterpolation';
import { guideFrames, sampleObjectPath } from '@/lib/animation/objectPathMotion';
import type { Point } from '@/engine/Types';
import { AnimationPathEditor } from '../panels/AnimationPathEditor';
import { ShapePathEditor, useIsShapePathEditing } from '../panels/ShapePathEditor';
import { GradientDirectionOverlay } from './GradientDirectionOverlay';
import { PerspectiveGizmo } from './PerspectiveGizmo';
import { SnapGuideOverlay, getSnapResults, getSnapBoxes, setSnapStageScale } from '@/lib/interaction/snapping';
import { shapeSpace } from '@/lib/shape/shapeSpace';
import { SelectionMarquee } from './SelectionMarquee';
import { isMarqueeGesture, normalizeMarquee, selectMarqueeTargets, type MarqueeCandidate } from '@/lib/interaction/marquee';
import { expandSelectionToGroups, resolveSelectAll } from '@/lib/interaction/groupSelection';
import { matchesLetter } from '@/lib/interaction/keyBinding';
import { useEscapeClaim } from '@/hooks/useEscapeClaim';
import { isVisibleInMode } from '@/lib/scene/visibility';
import { isPathAnimType } from '@/lib/animation/pathAnimTypes';
import { isAuthoringMode } from '@/lib/core/editorMode';
import { sceneDimensions } from '@/lib/scene/sceneDimensions';
import { anchorRideVector, anchorShift, isAnchorable } from '@/lib/spatial/anchorPoint';
import { AnchorMarker } from './AnchorMarker';
import { getObjectSizeFromProps } from '@/lib/spatial/objectSize';
import { SceneHeader, SCENE_BORDER_COLOR, SCENE_HEADER_HEIGHT, SCENE_HEADER_GAP } from '../shell/SceneHeader';
import { UpdateSceneCommand } from '@/engine/commands/SceneCommands';
import { getShapePaths, pathElementId } from '@/lib/shape/shape';
import { recenterShapeObject } from '@/lib/shape/shapeOrigin';
import { stagedTargetChanges } from '@/lib/interaction/stagedTarget';

import { clearAutoTextDimensions } from '@/lib/text/textMetrics';
import type { ShapePath, ShapePoint, SceneObject, ObjectProps } from '@/engine/Types';
import { SceneArtwork } from './SceneArtwork';
import { ObjectFrame } from './ObjectFrame';
import { groupNodeAttrs } from '@/lib/spatial/groupTransform';
import { isRenderable } from '@/lib/scene/objectHierarchy';
import { buildSceneTree, type SceneTreeNode } from '@/lib/scene/sceneTree';

function GhostSceneNode({
    node,
    rootOverrideProps,
}: {
    node: SceneTreeNode;
    rootOverrideProps?: ObjectProps;
}) {
    const obj = node.obj;
    const baseProps = rootOverrideProps ?? {
        ...obj.props,
        opacity: (obj.props.opacity ?? 1) * 0.4,
    };

    if (obj.type === 'group') {
        const nodeAttrs = groupNodeAttrs(baseProps);
        return (
            <Group
                key={`${obj.id}__ghost`}
                {...nodeAttrs}
                opacity={(baseProps.opacity ?? 1) * 0.4}
                listening={false}
            >
                {node.children.map(child => (
                    <GhostSceneNode key={child.obj.id} node={child} />
                ))}
            </Group>
        );
    }

    if (!isRenderable(obj)) return null;

    const ghostSceneObj = {
        ...obj,
        id: `${obj.id}__ghost`,
        props: obj.type === 'text' ? clearAutoTextDimensions(baseProps) : baseProps,
    };

    return (
        <EditorObject
            key={ghostSceneObj.id}
            sceneObject={ghostSceneObj}
            objectProps={ghostSceneObj.props}
            onSelect={() => { }}
            onTransform={() => { }}
            onDragEnd={() => { }}
            registerShape={() => { }}
        />
    );
}

interface EditorLayerProps {
    runtime: Runtime | null;
    className?: string;
    style?: Object;
}

/** The viewport as the layout needs to read it: where it is, and how big. */
interface LaidOutViewport {
    x: number;
    y: number;
    zoom: number;
    width: number;
    height: number;
    scale: number;
    fitted: boolean;
}

/**
 * Which workspace point the next layout should hold in the middle.
 *
 * A framing restored from a project file wins; a canvas that has been laid out
 * keeps whatever it was already centred on; anything else centres the canvas.
 * A restored framing with no centre is a project written before the view was
 * saved, which means fit rather than "leave it where the last project was".
 */
function heldCenter(
    view: LaidOutViewport,
    pending: ProjectView | null,
    canvasCenter: Point,
): Point {
    if (pending) return pending.center ?? canvasCenter;
    return view.fitted ? currentCenter(view) : canvasCenter;
}

/** The workspace point a laid-out viewport is centred on right now. */
function currentCenter(view: LaidOutViewport): Point {
    return viewportCenter(view, view, view.scale, view.zoom);
}

export function EditorLayer({ runtime, className, style }: EditorLayerProps) {
    const stageRef = useRef<Konva.Stage>(null);
    const layerRef = useRef<Konva.Layer>(null);
    const containerRef = useRef<HTMLDivElement>(null);
    const [syncManager, setSyncManager] = useState<EditorSyncManager | null>(null);
    const [stageSize, setStageSize] = useState({ width: DEFAULT_STAGE_WIDTH, height: DEFAULT_STAGE_HEIGHT, scale: 1 });
    const [stagePos, setStagePos] = useState({ x: 0, y: 0 });
    const [zoom, setZoom] = useState(1);
    const [shapeVersion, setShapeVersion] = useState(0);
    const isPanning = useRef(false);
    // Mirrored into state purely so the grab cursor re-renders; the ref stays
    // the source of truth for the pointer handlers, which must not wait for React.
    const [isPanningState, setIsPanningState] = useState(false);

    // The scene being edited, and the canvas it carries. Everything drawn below
    // is positioned in this scene's own coordinates; the group holding it is
    // what places those on the workspace.
    const activeScene = useActiveScene();
    const { width: STAGE_WIDTH, height: STAGE_HEIGHT } = sceneDimensions(activeScene);
    const sceneX = activeScene?.x ?? 0;
    const sceneY = activeScene?.y ?? 0;
    const sceneGroupRef = useRef<Konva.Group>(null);
    /** The scene whose name is being edited, if any. */
    const [renamingSceneId, setRenamingSceneId] = useState<string | null>(null);
    const selectedSceneId = useEditorStore(s => s.selectedSceneId);
    const selectScene = useEditorStore(s => s.selectScene);

    /**
     * The pointer in the active scene's coordinates.
     *
     * Object positions, snap boxes and shape points are all expressed in the
     * scene's own space, so a pointer taken from the stage would be out by the
     * scene's position on the workspace — every drag, click-to-draw and
     * rubber-band would land somewhere other than under the cursor.
     */
    const scenePointerPosition = useCallback((): Konva.Vector2d | null => {
        return sceneGroupRef.current?.getRelativePointerPosition() ?? null;
    }, []);
    const objects = useRuntimeStore(s => s.objects);
    const animations = useRuntimeStore(s => s.animations);
    const selectedIds = useEditorStore(s => s.selectedIds);
    const selectObject = useEditorStore(s => s.selectObject);
    const selectMany = useEditorStore(s => s.selectMany);
    const selectFromCanvas = useEditorStore(s => s.selectFromCanvas);
    const clearSelection = useEditorStore(s => s.clearSelection);
    const editorMode = useEditorStore(s => s.editorMode);
    const animationPanelOpen = useEditorStore(s => s.animationPanelOpen);
    const stagedAnimType = useEditorStore(s => s.stagedAnimType);
    const moveSubType = useEditorStore(s => s.moveSubType);
    const stagedPoints = useEditorStore(s => s.stagedPoints);
    const stagedObjectPath = useEditorStore(s => s.stagedObjectPath);
    const stagedOrientation = useEditorStore(s => s.stagedOrientation);
    // Subscribed rather than read on demand, so picking an anchor while
    // staging moves the ghost the moment the dropdown changes — the preview
    // is the only place the choice is visible before the animation exists.
    const stagedAnchor = useEditorStore(s => s.stagedAnchor);
    const effectiveType = stagedAnimType === 'move' ? moveSubType : stagedAnimType;
    const stagedProps = useEditorStore(s => s.stagedProps);
    const stagedPropsTouched = useEditorStore(s => s.stagedPropsTouched);
    const pathEditingAnimId = useEditorStore(s => s.pathEditingAnimId);
    const refreshObjects = useRuntimeStore(s => s.refreshObjects);
    const projectSettings = useProjectStore(s => s.projectSettings);
    const isExporting = useTimelineStore(s => s.isExporting);

    /**
     * Whether the canvas should show where the animation being staged would
     * leave the object.
     *
     * Asked of the effective type, so a move animation qualifies through the
     * movement sub-type it is built from: what the preview needs to know is the
     * shape of the path, not whether the user reached it through the compound
     * type or through the property type that carries one.
     *
     * Staging only. Once a path belongs to an animation on the timeline it is
     * edited through that animation, and the staged points the ghost is placed
     * from describe a draft that is no longer what the user is looking at.
     */
    const ghostPreviewVisible =
        editorMode === 'edit'
        && projectSettings.showGhostPreview
        && animationPanelOpen
        && pathEditingAnimId === null
        && selectedIds.length > 0
        && (effectiveType === 'direct' || effectiveType === 'waypoints' || effectiveType === 'bezier'
            // A followed path needs its reference before it describes anywhere;
            // without one the ghost would sit on top of the object itself.
            || (effectiveType === 'objectPath' && stagedObjectPath !== null));

    /**
     * The viewport as it stands right now.
     *
     * Pan, zoom and the fitted scale are also React state, because the Stage
     * has to render them — but a state update lands a frame late. Every resize
     * step is computed from the one before it, so reading a value React has not
     * committed yet made each step build on a stale baseline. Dragging a panel
     * produces a burst of those steps, and the accumulated error is what the
     * canvas was shaking from. The ref is written synchronously and is the only
     * thing the geometry is ever derived from.
     */
    const viewportRef = useRef({
        x: 0,
        y: 0,
        zoom: 1,
        width: DEFAULT_STAGE_WIDTH,
        height: DEFAULT_STAGE_HEIGHT,
        scale: 1,
        /** False until the container has been measured at least once. */
        fitted: false,
    });

    /**
     * A framing from a project file that the canvas has not adopted yet.
     *
     * Held here rather than read from the store inside the layout, because the
     * layout runs off a resize observer and must consume the framing exactly
     * once — a second pass would re-place a canvas the user had since panned.
     */
    const pendingViewRef = useRef<ProjectView | null>(null);

    /**
     * Publishes the framing to anything outside this component — the project
     * writer, principally. The centre rather than the position, because a
     * position only means something at the window size it was taken at.
     */
    const publishViewport = useCallback(() => {
        const view = viewportRef.current;
        if (!view.fitted) return;
        useViewportStore.getState().report(currentCenter(view), view.zoom);
    }, []);

    const commitPan = useCallback((pos: { x: number; y: number }) => {
        viewportRef.current.x = pos.x;
        viewportRef.current.y = pos.y;
        setStagePos(pos);
        publishViewport();
    }, [publishViewport]);

    const commitZoom = useCallback((next: number) => {
        viewportRef.current.zoom = next;
        setZoom(next);
        publishViewport();
    }, [publishViewport]);

    /** The workspace point the canvas sits centred on when nothing else is held. */
    const canvasCenter = useMemo(
        () => ({ x: STAGE_WIDTH / 2, y: STAGE_HEIGHT / 2 }),
        [STAGE_WIDTH, STAGE_HEIGHT],
    );

    /** Position that centres the canvas in the container at a given scale. */
    const getCenteredPosition = useCallback((scaleVal: number, zoomVal: number) => {
        return viewportPosition(canvasCenter, viewportRef.current, scaleVal, zoomVal);
    }, [canvasCenter]);

    /**
     * Re-fits the canvas to the container, keeping whatever the viewport was
     * centred on centred as the container changes size.
     *
     * One rule covers all three cases — a resize, a first fit, and a framing
     * restored from a project file — because all three ask the same question:
     * which workspace point stays in the middle. The re-fit used to be written
     * out as its own expression; it was always this same arithmetic.
     */
    const applyLayout = useCallback(() => {
        const container = containerRef.current;
        if (!container) return;

        const width = container.clientWidth;
        const height = container.clientHeight;
        // A panel dragged shut reports zero. Fitting to it yields a zero scale,
        // and the next resize divides by it — leaving the stage at NaN, which
        // it never recovers from. Nothing to lay out until it reopens.
        if (width <= 0 || height <= 0) return;

        const scale = Math.min(width / STAGE_WIDTH, height / STAGE_HEIGHT);
        if (!Number.isFinite(scale) || scale <= 0) return;

        const view = viewportRef.current;
        // A notification that carries no actual size change still costs a full
        // React commit, and the observer delivers plenty of them.
        if (view.fitted && view.width === width && view.height === height) return;

        // Read only once the guards above are cleared, so a layout that could
        // not run does not swallow the framing it was going to apply.
        const pending = pendingViewRef.current;
        pendingViewRef.current = null;

        const zoom = pending?.zoom ?? view.zoom;
        const held = heldCenter(view, pending, canvasCenter);
        const pos = viewportPosition(held, { width, height }, scale, zoom);

        viewportRef.current = { ...view, x: pos.x, y: pos.y, zoom, width, height, scale, fitted: true };
        setStagePos(pos);
        setStageSize({ width, height, scale });
        if (zoom !== view.zoom) setZoom(zoom);
        publishViewport();
    }, [STAGE_WIDTH, STAGE_HEIGHT, canvasCenter, publishViewport]);

    /**
     * Adopts a framing left behind by a project load.
     *
     * `fitted` is cleared so the layout runs even though the container has not
     * changed size, which it never has — the window is the same one the previous
     * project was open in.
     */
    const pendingView = useViewportStore(s => s.pending);
    useEffect(() => {
        if (!pendingView) return;
        useViewportStore.getState().clearPending();
        pendingViewRef.current = pendingView;
        viewportRef.current.fitted = false;
        applyLayout();
    }, [pendingView, applyLayout]);

    useEffect(() => {
        const container = containerRef.current;
        if (!container) return;

        let frame = 0;
        const resizeObserver = new ResizeObserver(() => {
            // One layout pass per frame. A panel drag delivers notifications
            // faster than the browser paints, and each one that runs the fit
            // immediately re-enters the observer through its own state update.
            if (frame) return;
            frame = requestAnimationFrame(() => {
                frame = 0;
                applyLayout();
            });
        });

        resizeObserver.observe(container);

        return () => {
            if (frame) cancelAnimationFrame(frame);
            resizeObserver.disconnect();
        };
    }, [applyLayout]);

    // A different canvas shape has no meaningful centre in common with the old
    // one, so it is re-fitted from scratch rather than carried across.
    useEffect(() => {
        viewportRef.current.fitted = false;
        applyLayout();
    }, [STAGE_WIDTH, STAGE_HEIGHT, applyLayout]);

    useEffect(() => {
        if (stageRef.current) {
            useRuntimeStore.getState().setStage(stageRef.current);
        }
        return () => {
            useRuntimeStore.getState().setStage(null);
        };
    }, []);

    useEffect(() => {
        applyLayout();
    }, [editorMode, applyLayout]);

    useEffect(() => {
        console.log('[EditorLayer] Init effect - runtime:', !!runtime, 'sceneGroup:', !!sceneGroupRef.current);

        if (!runtime || !sceneGroupRef.current) return;

        console.log('[EditorLayer] Creating sync manager');
        // The scene's group, not the layer: object nodes are mounted inside it,
        // and it is what a redraw has to be reached through.
        const sync = new EditorSyncManager(runtime, sceneGroupRef.current);

        setSyncManager(sync);

        return () => {
            console.log('[EditorLayer] Cleaning up sync manager');
            sync.destroy();
            setSyncManager(null);
        };
    }, [runtime]);

    useEffect(() => {
        if (!runtime) return;

        const unsubCreated = runtime.onObjectCreated((createdObject) => {
            if (createdObject) {
                syncManager?.syncFromRuntime(createdObject);
            }
            refreshObjects();
        });

        const unsubUpdated = runtime.onObjectUpdated(({ object }) => {
            if (object) {
                syncManager?.syncFromRuntime(object);
            }
            // Skip the React state update whenever the runtime is being stepped
            // rather than edited — playback, scrubbing, or an export. The store
            // write re-renders every object whose props the step replaced, which
            // is every animated object on every frame, and none of it is seen:
            // playback and scrubbing are drawn by the sync above, and an export
            // draws to a canvas of its own.
            const { playing, isScrubbing, isExporting } = useTimelineStore.getState();
            if (!playing && !isScrubbing && !isExporting) {
                refreshObjects();
            }
        });

        const onAnimComplete = () => {
            refreshObjects();
            useRuntimeStore.getState().refreshAnimations();
        };
        runtime.on('animation:complete', onAnimComplete);

        const unsubTimeline = useTimelineStore.subscribe((state, prevState) => {
            if (prevState.playing && !state.playing) {
                refreshObjects();
                useRuntimeStore.getState().refreshAnimations();
            }
        });

        const unsubRemoved = runtime.onObjectRemoved((removedObj) => {
            // Unregister the stale shape so TransformControls never attaches to it
            if (removedObj?.id) {
                syncManager?.unregisterShape(removedObj.id);
                // Also clear it from the editor selection immediately
                useEditorStore.getState().deselectObject(removedObj.id);
            }
            refreshObjects();
        });

        const unsubScene = runtime.onSceneLoad(() => {
            syncManager?.syncAllFromRuntime();
        });

        // The published scene list follows the runtime's own announcement now,
        // rather than every caller remembering to refresh it by hand.
        const unsubScenes = runtime.onScenesChanged(() => {
            useRuntimeStore.getState().refreshScenes();
        });

        return () => {
            unsubCreated?.();
            unsubUpdated?.();
            unsubRemoved?.();
            unsubScene?.();
            unsubScenes?.();
            unsubTimeline?.();
            runtime.off('animation:complete', onAnimComplete);
        };

    }, [syncManager, runtime]);

    // Snapping is quoted in screen pixels, so it has to know the current zoom to
    // convert that into the scene units everything else here works in.
    useEffect(() => {
        setSnapStageScale(stageSize.scale * (editorMode === 'preview' ? 1 : zoom));
    }, [stageSize.scale, zoom, editorMode]);

    // Force sync on every mode change: entering edit re-applies whatever the scene
    // panel's eye is hiding, and leaving it lifts those back into the render.
    useEffect(() => {
        syncManager?.syncAllFromRuntime();
    }, [editorMode, syncManager]);

    // Redraw when fonts load to ensure correct dimensions and font rendering
    useEffect(() => {
        const handleFontsLoaded = () => {
            console.log('[EditorLayer] Fonts loaded, redrawing stage');
            syncManager?.syncAllFromRuntime();

            // Force redraw of all text objects to fix offsets
            if (layerRef.current) {
                layerRef.current.batchDraw();
            }
        };

        if (document.fonts) {
            document.fonts.ready.then(handleFontsLoaded);
            document.fonts.addEventListener('loadingdone', handleFontsLoaded);
        }

        return () => {
            if (document.fonts) {
                document.fonts.removeEventListener('loadingdone', handleFontsLoaded);
            }
        };
    }, [syncManager]);

    const gridLines = useMemo(() => {
        if (!projectSettings.showGrid) return [];
        const width = STAGE_WIDTH;
        const height = STAGE_HEIGHT;
        const gridSize = projectSettings.gridSize;
        const offset = projectSettings.gridSize / 2; // Center offset to align with object centers
        const gridColor = projectSettings.gridColor;
        const gridOpacity = projectSettings.gridOpacity;
        const lines: React.JSX.Element[] = [];

        for (let i = offset; i <= width; i += gridSize) {
            lines.push(
                <Line
                    key={`v-${i}`}
                    name="editor-grid-line"
                    points={[i, 0, i, height]}
                    stroke={gridColor}
                    strokeWidth={1}
                    opacity={gridOpacity}
                    listening={false}
                />
            );
        }

        for (let i = offset; i <= height; i += gridSize) {
            lines.push(
                <Line
                    key={`h-${i}`}
                    name="editor-grid-line"
                    points={[0, i, width, i]}
                    stroke={gridColor}
                    strokeWidth={1}
                    opacity={gridOpacity}
                    listening={false}
                />
            );
        }
        return lines;
    }, [projectSettings.showGrid, projectSettings.gridSize, projectSettings.gridColor, projectSettings.gridOpacity]);

    // Clicks on the canvas treat a group as one object; the scene panel keeps
    // selecting the exact row that was clicked.
    const handleSelect = useCallback((id: string, multi: boolean) => {
        selectFromCanvas(id, multi);
    }, [selectFromCanvas]);

    const handleTransform = useCallback((shape: Konva.Node) => {
        if (!syncManager) return;
        syncManager.syncToRuntime(shape, false);
    }, [syncManager]);

    const handleDragEnd = useCallback((shape: Konva.Node) => {
        if (!syncManager) return;
        syncManager.syncToRuntime(shape);
    }, [syncManager]);

    const registerShape = useCallback((id: string, shape: Konva.Node) => {
        if (!syncManager) return;
        syncManager.registerShape(id, shape);
        // Bump version so selectedShapes re-evaluates after EditorObjects mount
        setShapeVersion(v => v + 1);
    }, [syncManager]);

    const enteredGroupPath = useEditorStore(s => s.enteredGroupPath);
    const toolMode = useEditorStore(s => s.toolMode);

    // While the shape path editor is active it owns all pointer interaction:
    // scene objects stop listening so dragging anchors/bezier handles across them
    // never grabs the object underneath (needed to trace paths over existing art).
    const isShapePathEditing = useIsShapePathEditing();

    // Drop any hover highlight left behind when objects stopped listening
    useEffect(() => {
        if (isShapePathEditing) {
            useEditorStore.getState().setHoveredId(null);
        }
    }, [isShapePathEditing]);

    // Drawing emits guides on hover, so they must be dropped when the tool is put down
    useEffect(() => {
        if (toolMode !== 'draw-shape') {
            useEditorStore.getState().clearSnapGuides();
        }
    }, [toolMode]);

    const handleStageClick = useCallback((e: Konva.KonvaEventObject<MouseEvent>) => {
        const stage = e.target.getStage();
        const state = useEditorStore.getState();

        // The mouse-up that ends a rubber band also raises a click on the
        // stage, which would clear the selection just made.
        if (marqueeJustCompletedRef.current) {
            marqueeJustCompletedRef.current = false;
            return;
        }

        // Do NOT exit shape edit mode when actively drawing a shape
        if (state.toolMode === 'draw-shape') {
            return;
        }

        if (e.target === stage) {
            if (state.morphEditingAnimId) {
                state.stopMorphEditing();
            } else {
                state.setEditingShapeId(null);
                if (state.toolMode === 'edit-shape') {
                    state.setToolMode('select');
                }
            }
            clearSelection();
        }
    }, [clearSelection]);

    const handleObjectContextMenu = useCallback((e: Konva.KonvaEventObject<PointerEvent>, objId: string) => {
        e.evt.preventDefault();
        e.evt.stopPropagation();

        // Read at call time rather than closing over it: this handler is passed
        // to every object on the canvas, and a new identity per selection change
        // would re-render all of them.
        if (!useEditorStore.getState().selectedIds.includes(objId)) {
            selectFromCanvas(objId, false);
        }

        // Stopped as well as suppressed: the menu dismisses itself on any
        // window-level contextmenu, so an event allowed through would close the
        // menu in the same tick this opens it.
        e.evt.stopPropagation();
        // 'scene', because the scene list is what draws it — the canvas has
        // always borrowed that menu rather than offering one of its own, which
        // is also how a right-click here offers Group and Convert to Shape.
        showContextMenu(e.evt.clientX, e.evt.clientY, 'scene');
    }, [selectFromCanvas]);


    const handleStageContextMenu = useCallback((e: Konva.KonvaEventObject<PointerEvent>) => {
        e.evt.preventDefault();

        e.evt.stopPropagation();
        showContextMenu(e.evt.clientX, e.evt.clientY, 'scene');
    }, []);


    const handleWheel = useCallback((e: Konva.KonvaEventObject<WheelEvent>) => {
        e.evt.preventDefault();

        const stage = stageRef.current;
        if (!stage) return;

        const view = viewportRef.current;
        const oldScale = view.zoom;
        const pointer = stage.getPointerPosition();
        if (!pointer) return;

        // Scaled by how far the wheel actually turned rather than a flat step
        // per event: a notched mouse wheel sends one large delta where a
        // trackpad sends a stream of small ones, and a fixed 10% per event made
        // the trackpad leap across the whole zoom range in a single gesture.
        // The line and page delta modes are normalised to pixels first.
        const deltaScale = e.evt.deltaMode === 1 ? 16 : e.evt.deltaMode === 2 ? 100 : 1;
        const delta = e.evt.deltaY * deltaScale;
        // Clamped so one oversized delta cannot jump more than a notch's worth.
        const step = Math.max(-100, Math.min(100, delta));
        const newScale = oldScale * Math.pow(1.0015, -step);

        const clampedScale = clamp(newScale, CANVAS_MIN_ZOOM, CANVAS_MAX_ZOOM);
        if (clampedScale === oldScale) return;

        // Calculate new position to zoom towards pointer
        const mousePointTo = {
            x: (pointer.x - view.x) / oldScale,
            y: (pointer.y - view.y) / oldScale,
        };

        commitZoom(clampedScale);
        commitPan({
            x: pointer.x - mousePointTo.x * clampedScale,
            y: pointer.y - mousePointTo.y * clampedScale,
        });
    }, [commitPan, commitZoom]);

    /**
     * The click-and-drag that pulls bezier tangents out of a point as it is
     * placed. `beforeDrag` is the path state from just after the point was
     * added, so the whole drag commits as one undo step on release rather than
     * one per pointer move.
     */
    const drawDragState = useRef<{
        objId: string;
        pathIdx: number;
        pointIdx: number;
        startX: number;
        startY: number;
        beforeDrag: { paths?: ShapePath[]; pathPoints?: ShapePoint[] } | null;
        moved: boolean;
    } | null>(null);

    /**
     * Turns the rubber band into a selection and puts it away.
     *
     * Bounds come from Konva rather than from each object's own width and
     * height: a node may be rotated, may be a path, or may be text whose extent
     * only its own layout knows, and getClientRect is the one measurement that
     * covers all of them.
     */
    const commitMarqueeSelection = useCallback((additive: boolean) => {
        const editorState = useEditorStore.getState();
        const box = editorState.selectionMarquee;
        editorState.setSelectionMarquee(null);
        marqueeJustCompletedRef.current = true;
        if (!box) return;

        // Bounds are taken relative to the scene group, not the layer: the band
        // is drawn in scene coordinates, so measuring the objects in the layer's
        // space would compare two different frames of reference the moment the
        // scene is anywhere but the origin.
        const sceneGroup = sceneGroupRef.current;
        const candidates: MarqueeCandidate[] = [];

        const sceneObjects = useRuntimeStore.getState().objects;
        for (const obj of sceneObjects) {
            // Through the tree, not the object's own flag. Skipping only
            // objects that carry the flag themselves let an unlocked member of
            // a locked group be caught, and the widening below then pulled the
            // locked group into the selection through it.
            if (isLockedInTree(sceneObjects, obj.id)) continue;
            // The scene panel's eye and the display switch both take an object
            // out of reach; a band should not pick up what cannot be seen.
            if (!isVisibleInMode(obj.props, 'edit')) continue;

            const node = syncManager?.getShape(obj.id);
            if (!node || !sceneGroup) continue;
            candidates.push({
                id: obj.id,
                bounds: node.getClientRect({ skipStroke: true, skipShadow: true, relativeTo: sceneGroup }),
            });
        }

        const hits = selectMarqueeTargets(candidates, box);
        const ids = expandSelectionToGroups(
            sceneObjects,
            hits,
            editorState.enteredGroupPath,
        );

        editorState.selectMany(ids, additive);
    }, [syncManager]);

    /**
     * Rubber-band selection in progress. `active` only becomes true once the
     * pointer has travelled far enough to mean a drag, so a plain click on empty
     * canvas still falls through to the handler that clears the selection.
     */
    const marqueeRef = useRef<{ origin: { x: number; y: number }; active: boolean; additive: boolean } | null>(null);
    /**
     * Konva raises `click` on mouse-up even after a rubber-band drag, because no
     * node was being dragged. Without this the stage's click handler would clear
     * the selection the marquee had just made.
     */
    const marqueeJustCompletedRef = useRef(false);

    /** Snapshot of a shape's path props, for the undo entry a gesture leaves behind. */
    const pathSnapshot = (objId: string) => {
        const obj = useRuntimeStore.getState().objects.find(o => o.id === objId);
        return obj ? { paths: obj.props.paths, pathPoints: obj.props.pathPoints } : null;
    };

    // The shape currently being traced, kept so its origin can be re-centered once drawing ends
    const drawingShapeId = useRef<string | null>(null);

    // A path's origin sits wherever its first point was clicked. Once drawing finishes
    // (closed the path, pressed Escape, switched tool) move the origin to the middle of
    // every sub-path so the object is anchored at its own center like every other type.
    useEffect(() => {
        if (toolMode === 'draw-shape') return;
        const objId = drawingShapeId.current;
        drawingShapeId.current = null;
        if (objId) recenterShapeObject(objId);
    }, [toolMode]);

    /**
     * Snaps a point being placed (or a tangent being dragged out) while drawing.
     * Same rules as editing an existing anchor: the canvas, the points already on
     * the path being drawn, and every other object on the stage.
     */
    const snapDrawPoint = useCallback((
        pointer: { x: number; y: number },
        selObj: SceneObject | null | undefined,
        pathIdx?: number
    ) => {
        const refPoints: { x: number; y: number }[] = [];

        if (selObj && selObj.type === 'shape') {
            // Through the shape's own map, not by adding its position. The
            // pointer being matched against these is in scene coordinates, so a
            // rotated, scaled or grouped shape offered its existing points as
            // snap targets at places they are not drawn.
            const space = shapeSpace(useRuntimeStore.getState().objects, selObj.id, selObj.props);
            const paths = getShapePaths(selObj.props);
            const idx = Math.max(0, Math.min(pathIdx ?? useEditorStore.getState().activePathIndex ?? 0, paths.length - 1));
            (paths[idx]?.pathPoints || []).forEach(p => refPoints.push(space.toScene(p)));
        }

        const { snappedX, snappedY, guides } = getSnapResults(
            pointer.x,
            pointer.y,
            0,
            0,
            STAGE_WIDTH,
            STAGE_HEIGHT,
            refPoints,
            getSnapBoxes(selObj ? [selObj.id] : []),
            false
        );

        if (useProjectStore.getState().projectSettings.showSnapGuides) {
            useEditorStore.getState().setSnapGuides(guides);
        }

        return { x: snappedX, y: snappedY };
    }, [STAGE_WIDTH, STAGE_HEIGHT]);

    /**
     * The in-progress header drag: where the pointer went down, in stage
     * coordinates, and where the scene sat at that moment.
     *
     * A ref for the same reason panning uses one — the handlers are registered
     * once and must not wait for React to tell them where the gesture started.
     */
    const sceneDragRef = useRef<{
        sceneId: string;
        pointer: { x: number; y: number };
        origin: { x: number; y: number };
        moved: boolean;
    } | null>(null);

    /**
     * Begins a scene drag, and selects the scene whether or not one follows —
     * a click on the header is how a scene is picked.
     */
    const handleSceneHeaderPointerDown = useCallback((e: Konva.KonvaEventObject<MouseEvent>) => {
        if (e.evt.button !== 0 || !activeScene) return;
        // The header is not part of the canvas, so a press on it must not also
        // arm the rubber band or reach the objects underneath.
        e.cancelBubble = true;

        const pointer = stageRef.current?.getRelativePointerPosition();
        if (!pointer) return;

        selectScene(activeScene.id);
        sceneDragRef.current = {
            sceneId: activeScene.id,
            pointer,
            origin: { x: activeScene.x, y: activeScene.y },
            moved: false,
        };
    }, [activeScene, selectScene]);

    /**
     * Commits a rename, or abandons it when the name is unchanged or empty.
     *
     * Recorded as a discrete edit so it never merges with a drag of the same
     * scene: those are two separate decisions, and coalescing them would make
     * one undo take back both.
     */
    const commitSceneRename = useCallback((sceneId: string, value: string) => {
        setRenamingSceneId(null);
        const scene = useRuntimeStore.getState().scenes.find(s => s.id === sceneId);
        const name = value.trim();
        if (!scene || !name || name === scene.name) return;

        useHistoryStore.getState().executeCommand(
            new UpdateSceneCommand(sceneId, { name: scene.name }, { name }, { coalesce: false }),
        );
    }, []);

    /** Applies a header drag. Called from the stage's move handler. */
    const dragSceneTo = useCallback((pointer: { x: number; y: number }) => {
        const drag = sceneDragRef.current;
        if (!drag) return;

        const next = {
            x: drag.origin.x + (pointer.x - drag.pointer.x),
            y: drag.origin.y + (pointer.y - drag.pointer.y),
        };
        drag.moved = true;
        // Every move is a command, and they coalesce into one history entry, so
        // undo returns to where the drag began rather than stepping back
        // through it.
        useHistoryStore.getState().executeCommand(
            new UpdateSceneCommand(drag.sceneId, drag.origin, next),
        );
    }, []);

    const handleMouseDown = useCallback((e: Konva.KonvaEventObject<MouseEvent>) => {
        if (e.evt.button === 1) {
            isPanning.current = true;
            setIsPanningState(true);
            e.evt.preventDefault();
            return;
        }

        // Cleared here rather than only in the stage click handler: a band that
        // ends with the pointer off-stage never produces that click, and a stale
        // flag would swallow the next real one.
        marqueeJustCompletedRef.current = false;

        const editorState = useEditorStore.getState();
        const isDrawingMode = editorState.toolMode === 'draw-shape';
        const isCtrlClick = Boolean(e.evt.ctrlKey || e.evt.metaKey);
        const isAltClick = Boolean(e.evt.altKey);

        // Ctrl+click only starts drawing while shape edit mode is active
        // (mirrors the conditions that mount ShapePathEditor); otherwise
        // ctrl+click keeps its normal selection behavior.
        const isShapeEditActive =
            isDrawingMode ||
            editorState.toolMode === 'edit-shape' ||
            editorState.editingShapeId !== null ||
            editorState.morphEditingAnimId !== null;

        // A press on empty canvas arms a rubber band. Nothing is drawn yet:
        // whether this becomes a marquee or a click that clears the selection is
        // decided by how far the pointer travels next.
        if (
            e.evt.button === 0 &&
            !isDrawingMode &&
            !isShapeEditActive &&
            !isShapePathEditing &&
            e.target === stageRef.current
        ) {
            const pointer = scenePointerPosition();
            if (pointer) marqueeRef.current = { origin: pointer, active: false, additive: e.evt.shiftKey };
        }

        if (isDrawingMode || (isCtrlClick && isShapeEditActive)) {
            const pointer = scenePointerPosition();
            if (!pointer) return;

            if (isCtrlClick) {
                e.evt.preventDefault();
            }

            const isMorphEditing = editorState.morphEditingAnimId !== null;
            const selId = editorState.editingShapeId || editorState.selectedIds[0];
            const selObj = selId ? useRuntimeStore.getState().objects.find(o => o.id === selId) : null;

            if (selObj && selObj.type === 'shape') {
                if (isMorphEditing) {
                    if (isCtrlClick) e.evt.preventDefault();
                    return;
                }
                // The same map the path editor draws with — literally the
                // same function, because this having its own copy is what let
                // the two disagree. It added the object's position and stopped,
                // and then folded the group chain into a single scale factor;
                // either way the point a click committed landed somewhere other
                // than the rubber-band that previewed it.
                const drawSpace = shapeSpace(objects, selObj.id, selObj.props);
                const toShapeLocal = (point: Point) => drawSpace.toLocal(point);
                const toSceneFromShape = (point: Point) => drawSpace.toScene(point);
                const existingPaths = getShapePaths(selObj.props);
                const currentActivePathIdx = useEditorStore.getState().activePathIndex || 0;

                if (isCtrlClick) {
                    // A brand new sub-path has no siblings yet, so it snaps to the canvas and other objects only
                    const snapPt = snapDrawPoint(pointer, selObj, existingPaths.length);
                    const newPath: ShapePath = {
                        id: pathElementId('path'),
                        name: `Path ${existingPaths.length + 1}`,
                        pathPoints: [
                            {
                                id: pathElementId('pt'),
                                ...toShapeLocal(snapPt),
                                ...(isAltClick ? { cp1: { x: -35, y: 0 }, cp2: { x: 35, y: 0 } } : {}),
                            },
                        ],
                        closed: false,
                    };
                    const updatedPaths = [...existingPaths, newPath];
                    const newPathIdx = updatedPaths.length - 1;
                    useEditorStore.getState().setEditingShapeId(selObj.id);
                    useEditorStore.getState().setToolMode('draw-shape');
                    useEditorStore.getState().setActivePathIndex(newPathIdx);
                    useEditorStore.getState().setActiveShapePointIndex(0);

                    const cmd = new UpdatePropertyCommand(
                        selObj.id,
                        { paths: selObj.props.paths, pathPoints: selObj.props.pathPoints },
                        { paths: updatedPaths, pathPoints: updatedPaths[0].pathPoints }
                    );
                    useHistoryStore.getState().executeCommand(cmd);

                    drawingShapeId.current = selObj.id;
                    drawDragState.current = {
                        objId: selObj.id,
                        pathIdx: newPathIdx,
                        pointIdx: 0,
                        startX: snapPt.x,
                        startY: snapPt.y,
                        beforeDrag: pathSnapshot(selObj.id),
                        moved: false,
                    };
                } else if (isDrawingMode) {
                    const targetPathIdx = Math.min(currentActivePathIdx, existingPaths.length - 1);
                    const targetPath = existingPaths[targetPathIdx] || existingPaths[0];
                    const currentPoints = targetPath.pathPoints || [];
                    const p0 = currentPoints[0];
                    const snapPt = snapDrawPoint(pointer, selObj, targetPathIdx);

                    // Check if snapping to initial point (P0) to complete and close sub-path.
                    // Measured on the snapped point so this agrees with the close-ring preview.
                    if (p0 && currentPoints.length >= 3) {
                        const startAt = toSceneFromShape(p0);
                        const distToStart = Math.hypot(snapPt.x - startAt.x, snapPt.y - startAt.y);
                        if (distToStart < 20) {
                            const updatedPaths = [...existingPaths];
                            updatedPaths[targetPathIdx] = { ...targetPath, closed: true };
                            const cmd = new UpdatePropertyCommand(
                                selObj.id,
                                { paths: selObj.props.paths, closed: selObj.props.closed },
                                { paths: updatedPaths, closed: updatedPaths[0].closed }
                            );
                            useHistoryStore.getState().executeCommand(cmd);
                            useEditorStore.getState().setToolMode('select');
                            useEditorStore.getState().setEditingShapeId(null);
                            useEditorStore.getState().clearSnapGuides();
                            drawDragState.current = null;
                            return;
                        }
                    }

                    // Compute path-aligned bezier handles when Alt is held
                    let bezierHandles = {};
                    if (isAltClick) {
                        const lastPt = currentPoints[currentPoints.length - 1];
                        if (lastPt) {
                            const droppedAt = toShapeLocal(snapPt);
                            const dx = droppedAt.x - lastPt.x;
                            const dy = droppedAt.y - lastPt.y;
                            const len = Math.hypot(dx, dy);
                            const handleLen = 35;
                            if (len > 0) {
                                const nx = (dx / len) * handleLen;
                                const ny = (dy / len) * handleLen;
                                bezierHandles = { cp1: { x: Math.round(-nx), y: Math.round(-ny) }, cp2: { x: Math.round(nx), y: Math.round(ny) } };
                            } else {
                                bezierHandles = { cp1: { x: -handleLen, y: 0 }, cp2: { x: handleLen, y: 0 } };
                            }
                        } else {
                            bezierHandles = { cp1: { x: -35, y: 0 }, cp2: { x: 35, y: 0 } };
                        }
                    }

                    const newPt = {
                        id: pathElementId('pt'),
                        ...toShapeLocal(snapPt),
                        ...bezierHandles,
                    };
                    const updatedPoints = [...currentPoints, newPt];
                    const updatedPaths = [...existingPaths];
                    updatedPaths[targetPathIdx] = { ...targetPath, pathPoints: updatedPoints };
                    useEditorStore.getState().setEditingShapeId(selObj.id);
                    useEditorStore.getState().setToolMode('draw-shape');
                    useEditorStore.getState().setActivePathIndex(targetPathIdx);
                    useEditorStore.getState().setActiveShapePointIndex(updatedPoints.length - 1);

                    const cmd = new UpdatePropertyCommand(
                        selObj.id,
                        { paths: selObj.props.paths, pathPoints: selObj.props.pathPoints },
                        { paths: updatedPaths, pathPoints: updatedPaths[0].pathPoints }
                    );
                    useHistoryStore.getState().executeCommand(cmd);

                    drawingShapeId.current = selObj.id;
                    drawDragState.current = {
                        objId: selObj.id,
                        pathIdx: targetPathIdx,
                        pointIdx: updatedPoints.length - 1,
                        startX: snapPt.x,
                        startY: snapPt.y,
                        beforeDrag: pathSnapshot(selObj.id),
                        moved: false,
                    };
                }
            } else {
                const snapPt = snapDrawPoint(pointer, null);
                const firstPt = {
                    id: pathElementId('pt'),
                    x: 0,
                    y: 0,
                    ...(isAltClick ? { cp1: { x: -35, y: 0 }, cp2: { x: 35, y: 0 } } : {}),
                };
                const firstPath: ShapePath = {
                    id: `path_${Date.now()}`,
                    name: 'Path 1',
                    pathPoints: [firstPt],
                    closed: false,
                };
                const cmd = new AddObjectCommand('shape', {
                    x: Math.round(snapPt.x),
                    y: Math.round(snapPt.y),
                    paths: [firstPath],
                    pathPoints: [firstPt],
                    closed: false,
                    color: '#3b82f6',
                    stroke: false,
                    strokeColor: '#ffffff',
                    strokeWidth: 1,
                });
                useHistoryStore.getState().executeCommand(cmd);
                const newId = cmd.getCreatedId();
                if (newId) {
                    selectObject(newId, false);
                    useEditorStore.getState().setActivePathIndex(0);
                    useEditorStore.getState().setActiveShapePointIndex(0);
                    useEditorStore.getState().setEditingShapeId(newId);
                    useEditorStore.getState().setToolMode('draw-shape');
                    drawingShapeId.current = newId;
                    drawDragState.current = {
                        objId: newId,
                        pathIdx: 0,
                        pointIdx: 0,
                        startX: snapPt.x,
                        startY: snapPt.y,
                        beforeDrag: pathSnapshot(newId),
                        moved: false,
                    };
                }
            }
        }
    }, [selectObject, snapDrawPoint]);

    const handleMouseMove = useCallback((e: Konva.KonvaEventObject<MouseEvent>) => {
        const stage = stageRef.current;

        // A header drag takes the gesture for itself: the scene is moving, so
        // nothing that reads the pointer in scene coordinates would get a
        // stable answer while it does.
        if (sceneDragRef.current) {
            const pointer = stage?.getRelativePointerPosition();
            if (pointer) dragSceneTo(pointer);
            return;
        }

        if (stage) {
            const rawPointer = scenePointerPosition();
            if (rawPointer) {
                // While drawing, the cursor itself snaps so the rubber-band preview
                // shows exactly where the next point will land
                const editorState = useEditorStore.getState();
                const isDrawing = editorState.toolMode === 'draw-shape';
                let pointer = rawPointer;

                if (isDrawing) {
                    const drawObjId = drawDragState.current?.objId || editorState.editingShapeId || editorState.selectedIds[0];
                    const drawObj = drawObjId ? useRuntimeStore.getState().objects.find(o => o.id === drawObjId) : null;
                    pointer = snapDrawPoint(rawPointer, drawObj, drawDragState.current?.pathIdx);
                }

                useEditorStore.getState().setMouseStagePos(pointer);

                const marquee = marqueeRef.current;
                if (marquee) {
                    // Read continuously rather than at press time: shift is a
                    // modifier on the result, and the user reaches for it while
                    // the band is already out.
                    marquee.additive = e.evt.shiftKey;
                    const view = viewportRef.current;
                    if (!marquee.active && isMarqueeGesture(marquee.origin, rawPointer, view.scale * view.zoom)) {
                        marquee.active = true;
                        useEditorStore.getState().clearSnapGuides();
                    }
                    if (marquee.active) {
                        useEditorStore.getState().setSelectionMarquee(normalizeMarquee(marquee.origin, rawPointer));
                    }
                }

                // Dynamically build Bezier handles if dragging out from point creation
                if (drawDragState.current) {
                    const { objId, pathIdx, pointIdx, startX, startY } = drawDragState.current;
                    const dx = pointer.x - startX;
                    const dy = pointer.y - startY;

                    if (Math.hypot(dx, dy) > 3) {
                        const targetObj = useRuntimeStore.getState().objects.find(o => o.id === objId);
                        if (targetObj && targetObj.props) {
                            const paths = getShapePaths(targetObj.props);
                            const targetPath = paths[pathIdx];
                            if (targetPath && targetPath.pathPoints[pointIdx]) {
                                const pts = [...targetPath.pathPoints];
                                pts[pointIdx] = {
                                    ...pts[pointIdx],
                                    cp2: { x: Math.round(dx), y: Math.round(dy) },
                                    cp1: { x: Math.round(-dx), y: Math.round(-dy) },
                                };
                                const updatedPaths = [...paths];
                                updatedPaths[pathIdx] = { ...targetPath, pathPoints: pts };
                                // Written straight to the runtime: this fires on
                                // every pointer move, and one command each would
                                // bury the history under sub-pixel steps. The
                                // whole drag is committed once, on mouse up.
                                useRuntimeStore.getState().runtime?.update(targetObj, {
                                    paths: updatedPaths,
                                    pathPoints: updatedPaths[0].pathPoints,
                                });
                                useRuntimeStore.getState().refreshObjects();
                                if (drawDragState.current) drawDragState.current.moved = true;
                            }
                        }
                    }
                }
            }
        }

        if (!isPanning.current || !stage) return;

        commitPan({
            x: viewportRef.current.x + e.evt.movementX,
            y: viewportRef.current.y + e.evt.movementY,
        });
    }, [snapDrawPoint, commitPan]);

    /**
     * Ends whatever gesture the canvas had in flight.
     *
     * Also bound to the window, because a button released outside the stage
     * never reaches Konva: without it the canvas keeps panning, or keeps
     * pulling a tangent, until the next click somewhere inside.
     */
    const endCanvasGesture = useCallback(() => {
        if (isPanning.current) {
            isPanning.current = false;
            setIsPanningState(false);
        }

        sceneDragRef.current = null;

        const marquee = marqueeRef.current;
        marqueeRef.current = null;
        if (marquee?.active) {
            commitMarqueeSelection(marquee.additive);
        }

        const drag = drawDragState.current;
        drawDragState.current = null;
        if (!drag || !drag.moved || !drag.beforeDrag) return;

        const after = pathSnapshot(drag.objId);
        if (!after) return;
        useHistoryStore.getState().executeCommand(
            new UpdatePropertyCommand(drag.objId, drag.beforeDrag, after)
        );
    }, [commitMarqueeSelection]);

    useEffect(() => {
        window.addEventListener('mouseup', endCanvasGesture);
        window.addEventListener('blur', endCanvasGesture);
        return () => {
            window.removeEventListener('mouseup', endCanvasGesture);
            window.removeEventListener('blur', endCanvasGesture);
        };
    }, [endCanvasGesture]);

    // A band in flight is abandoned on its own, leaving the selection it was
    // about to replace untouched — so it is a gesture, and it outranks the two
    // claims below even though all three used to live in one handler that ran
    // all of them.
    useEscapeClaim('gesture', () => {
        if (!marqueeRef.current) return false;
        marqueeRef.current = null;
        useEditorStore.getState().setSelectionMarquee(null);
        marqueeJustCompletedRef.current = true;
        return true;
    });

    useEscapeClaim('mode', () => {
        const editor = useEditorStore.getState();
        const drawing = editor.toolMode === 'draw-shape' || editor.toolMode === 'edit-shape';
        if (!editor.editingShapeId && !drawing) return false;

        editor.setEditingShapeId(null);
        if (drawing) editor.setToolMode('select');
        return true;
    });

    // The last resort, and the only thing Escape did unconditionally before:
    // whatever else was in progress, the selection went too.
    useEscapeClaim('selection', () => {
        if (useEditorStore.getState().selectedIds.length === 0) return false;
        clearSelection();
        return true;
    });

    useEffect(() => {
        // Canvas shortcuts must never fire while the user is typing: Ctrl+A in a
        // name field selected every object on the stage instead of the text.
        const handleKeyDown = (e: KeyboardEvent) => {
            if (isTextEntryTarget(document.activeElement)) return;

            // Neither Delete nor Escape is handled here. Delete means different
            // things in different places — a path point, an animation, the
            // selection — and the router in `useKeyboardShortcuts` owns that
            // decision; Escape is claimed above, at the three priorities this
            // one handler used to run all of at once.

            // Ctrl+A to select all, at the level being worked at.
            if ((e.ctrlKey || e.metaKey) && matchesLetter(e, 'a')) {
                e.preventDefault();
                const { enteredGroupPath } = useEditorStore.getState();
                selectMany(resolveSelectAll(objects, enteredGroupPath));
            }

            // Reset zoom with Ctrl+0
            if ((e.ctrlKey || e.metaKey) && e.key === '0') {
                e.preventDefault();
                commitZoom(1);
                commitPan(getCenteredPosition(viewportRef.current.scale, 1));
            }

            // Space is not handled here either. That same router owns it,
            // listens in the capture phase and stops the event dead, so this
            // branch had never run since the router was added — and it would
            // have been the wrong one of the two if it had, having no guard for
            // design mode, where there is no animation to play.
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [objects, selectMany, commitPan, commitZoom, getCenteredPosition]);

    useEffect(() => {
        let cancelled = false;
        const unlistenPromise = listen<void>('menu-reset-view', () => {
            if (cancelled) return;
            commitZoom(1);
            commitPan(getCenteredPosition(viewportRef.current.scale, 1));
        });
        return () => {
            cancelled = true;
            unlistenPromise.then((unlisten) => unlisten?.());
        };
    }, [commitPan, commitZoom, getCenteredPosition]);


    // shapeVersion is referenced so this re-evaluates whenever shapes register
    const selectedShapes = useMemo(() => {
        void shapeVersion;
        return selectedIds
            .map(id => {
                const obj = objects.find(o => o.id === id);
                if (obj?.props.display === false || obj?.type === 'audio') return undefined;
                return syncManager?.getShape(id);
            })
            .filter((shape): shape is Konva.Shape => shape !== undefined);
    }, [selectedIds, objects, syncManager, shapeVersion]);

    // The scene is a forest, not a list: a group object is a real node whose
    // transform Konva applies to everything nested inside it.
    const sceneTree = useMemo(() => buildSceneTree(objects), [objects]);

    // Preview always shows only what the export will. Edit mode does too when
    // the project asks for it, and otherwise leaves the margins visible so an
    // object staged off-canvas can still be found and dragged back.
    const clipToCanvas = editorMode === 'preview' || projectSettings.clipToCanvas;

    /**
     * What one screen pixel is worth in scene units.
     *
     * Editor furniture drawn inside the stage — the canvas hairline, the scene
     * header — divides by this so it keeps a constant size on screen while the
     * artwork around it scales.
     */
    const effectiveScale = stageSize.scale * (editorMode === 'preview' ? 1 : zoom);

    const canvasFocus = useEditContextProps('canvas');

    if (!runtime) {
        return null;
    }




    return (
        <div
            ref={containerRef}
            className={cn('absolute inset-0 pointer-events-auto', className)}
            style={style}
            onContextMenu={(e) => e.preventDefault()}
            {...canvasFocus}
        >
            <Stage
                ref={stageRef}
                width={stageSize.width}
                height={stageSize.height}
                x={editorMode === 'preview' ? (stageSize.width - STAGE_WIDTH * stageSize.scale) / 2 : stagePos.x}
                y={editorMode === 'preview' ? (stageSize.height - STAGE_HEIGHT * stageSize.scale) / 2 : stagePos.y}
                scaleX={stageSize.scale * (editorMode === 'preview' ? 1 : zoom)}
                scaleY={stageSize.scale * (editorMode === 'preview' ? 1 : zoom)}
                onClick={handleStageClick}
                onWheel={editorMode === 'preview' ? undefined : handleWheel}
                onMouseDown={editorMode === 'preview' ? undefined : handleMouseDown}
                onMouseMove={editorMode === 'preview' ? undefined : handleMouseMove}
                onMouseUp={editorMode === 'preview' ? undefined : endCanvasGesture}
                onContextMenu={handleStageContextMenu}

                style={{
                    backgroundColor: projectSettings.workspaceColor,
                    cursor: isPanningState ? 'grabbing' : toolMode === 'draw-shape' ? 'crosshair' : 'default',
                }}
            >
                {/* Listening stays on while playing: with the layer deaf, a
                    video on the canvas cannot be dragged until pause, which
                    read as the editor freezing. The per-frame evaluation owns
                    an *animated* object's transform either way, so playback
                    still wins over a drag on anything being animated — the
                    gate was costing more than it protected. */}
                <Layer ref={layerRef} listening={!isShapePathEditing && !isExporting}>
                    {/* The scene, placed on the workspace.
                        Everything inside is drawn in the scene's own
                        coordinates, so a scene that has been moved changes only
                        this group's position and nothing that it contains. The
                        clip belongs here rather than on the layer for the same
                        reason: it is the canvas' edge, not the viewport's.

                        Not the only clip in the tree: a render puts a second one
                        on the layer for its duration, sized from the export's
                        own dimensions rather than from this scene — see
                        `stageOverrides.overridePlan`. */}
                    <SceneArtwork
                        sceneGroupRef={sceneGroupRef}
                        sceneTree={sceneTree}
                        objects={objects}
                        sceneX={sceneX}
                        sceneY={sceneY}
                        stageWidth={STAGE_WIDTH}
                        stageHeight={STAGE_HEIGHT}
                        clipToCanvas={clipToCanvas}
                        backgroundColor={projectSettings.backgroundColor || DEFAULT_BACKGROUND_COLOR}
                        gridLines={isAuthoringMode(editorMode) ? gridLines : undefined}
                        enteredGroupPath={enteredGroupPath}
                        handleSelect={handleSelect}
                        handleTransform={handleTransform}
                        handleDragEnd={handleDragEnd}
                        registerShape={registerShape}
                        handleObjectContextMenu={handleObjectContextMenu}
                    />

                    {/* The hairline separating the canvas from the workspace.
                        Drawn outside the group, and so outside its clip: a
                        stroke sits centred on its path, and clipping would take
                        the outer half of it and leave a half-width line. Being
                        a sibling also puts it over the artwork, which is where
                        a canvas edge belongs. Scaled so it stays one pixel at
                        any zoom rather than growing into a border. */}
                    <Rect
                        name={SCENE_BORDER_NAME}
                        x={sceneX}
                        y={sceneY}
                        width={STAGE_WIDTH}
                        height={STAGE_HEIGHT}
                        stroke={SCENE_BORDER_COLOR}
                        strokeWidth={1 / effectiveScale}
                        listening={false}
                    />

                    {/* Outside the clip and above the canvas: the header is
                        furniture around the scene, not content in it. */}
                    {activeScene && isAuthoringMode(editorMode) && (
                        <SceneHeader
                            scene={activeScene}
                            width={STAGE_WIDTH}
                            stageScale={effectiveScale}
                            selected={selectedSceneId === activeScene.id}
                            renaming={renamingSceneId === activeScene.id}
                            onPointerDown={handleSceneHeaderPointerDown}
                            onDoubleClick={() => setRenamingSceneId(activeScene.id)}
                        />
                    )}
                </Layer>

                <Layer listening={isAuthoringMode(editorMode)}>
                    {/* Carries the same transform as the scene group in the
                        layer below: every overlay draws in scene coordinates —
                        object bounds, snap guides, path handles — so without
                        this they would all sit at the origin while the scene
                        they describe had moved. */}
                    <Group x={sceneX} y={sceneY}>
                    {/* Ghost Preview — where the staged animation would leave the object. */}
                    {ghostPreviewVisible && (() => {
                        const primaryObj = objects.find(o => o.id === selectedIds[0]);
                        if (!primaryObj) return null;

                        const primaryObjAnims = animations.filter(a => a.objId === primaryObj.id);
                        const primaryAnimsSortedByEnd = [...primaryObjAnims].sort((a, b) => {
                            const aEnd = (a.delay || 0) + (a.duration || 0);
                            const bEnd = (b.delay || 0) + (b.duration || 0);
                            return bEnd - aEnd;
                        });
                        const primaryAnimWithTargetPos = primaryAnimsSortedByEnd.find(a =>
                            (a.to && (a.to.x !== undefined || a.to.y !== undefined)) ||
                            (a.waypoints && a.waypoints.length > 0) ||
                            (a.bezier && a.bezier.length > 0)
                        );

                        let primaryStartX = primaryObj.props.x ?? primaryObj.baseProps?.x ?? 0;
                        let primaryStartY = primaryObj.props.y ?? primaryObj.baseProps?.y ?? 0;
                        if (primaryAnimWithTargetPos) {
                            if (primaryAnimWithTargetPos.to && primaryAnimWithTargetPos.to.x !== undefined) {
                                primaryStartX = primaryAnimWithTargetPos.to.x;
                                primaryStartY = primaryAnimWithTargetPos.to.y ?? primaryStartY;
                            } else if (primaryAnimWithTargetPos.waypoints && primaryAnimWithTargetPos.waypoints.length > 0) {
                                const last = primaryAnimWithTargetPos.waypoints[primaryAnimWithTargetPos.waypoints.length - 1];
                                primaryStartX = last.x; primaryStartY = last.y;
                            } else if (primaryAnimWithTargetPos.bezier && primaryAnimWithTargetPos.bezier.length >= 4) {
                                const last = primaryAnimWithTargetPos.bezier[3];
                                primaryStartX = last.x; primaryStartY = last.y;
                            }
                        }

                        /**
                         * Where a followed path would leave the object, shared by
                         * the whole selection: every object riding one lands on
                         * the same point, which is what the engine does too.
                         */
                        const followedEnd = effectiveType === 'objectPath' && stagedObjectPath
                            ? sampleObjectPath(
                                stagedObjectPath,
                                objects.find(o => o.id === stagedObjectPath.shapeId),
                                1,
                                guideFrames(objects, stagedObjectPath.shapeId, selectedIds[0]),
                            )
                            : null;

                        /**
                         * The heading the staged move would leave the object at,
                         * or null when it does not turn it.
                         *
                         * One value for the whole selection: the per-object offset
                         * below is a translation, and a translation cannot change
                         * a direction. Asked of the staged animation type rather
                         * than the movement type, because the orientation is
                         * committed by everything that travels — the three
                         * compound movements as well as a `move` — and by nothing
                         * else.
                         */
                        const stagedHeading = (!isPathAnimType(stagedAnimType) || stagedOrientation !== 'local')
                            ? null
                            : followedEnd
                                ? followedEnd.heading
                                : stagedPoints.length === 0
                                    ? null
                                    : moveHeadingAt({
                                        from: { x: primaryStartX, y: primaryStartY },
                                        to: stagedPoints[stagedPoints.length - 1],
                                        waypoints: effectiveType === 'waypoints' ? stagedPoints : undefined,
                                        // Through the same function the commit
                                        // and the on-canvas preview use, so the
                                        // ghost cannot promise a different path
                                        // from the one that will be recorded.
                                        bezier: effectiveType === 'bezier'
                                            ? toCubic(stagedPoints) ?? undefined
                                            : undefined,
                                    }, 1);

                        return objects
                            .filter(obj => selectedIds.includes(obj.id) && obj.type !== 'audio')
                            .map(obj => {
                                const objAnims = animations.filter(a => a.objId === obj.id);
                                const latestAnim = [...objAnims].sort((a, b) => {
                                    const aEnd = (a.delay || 0) + (a.duration || 0);
                                    const bEnd = (b.delay || 0) + (b.duration || 0);
                                    return bEnd - aEnd;
                                })[0] || null;

                                const objAnimWithTargetPos = objAnims.sort((a, b) => {
                                    const aEnd = (a.delay || 0) + (a.duration || 0);
                                    const bEnd = (b.delay || 0) + (b.duration || 0);
                                    return bEnd - aEnd;
                                }).find(a =>
                                    (a.to && (a.to.x !== undefined || a.to.y !== undefined)) ||
                                    (a.waypoints && a.waypoints.length > 0) ||
                                    (a.bezier && a.bezier.length > 0)
                                );

                                let fromX = obj.props.x ?? obj.baseProps?.x ?? 0;
                                let fromY = obj.props.y ?? obj.baseProps?.y ?? 0;
                                if (latestAnim && latestAnim.to) {
                                    if (latestAnim.to.x !== undefined) fromX = latestAnim.to.x;
                                    if (latestAnim.to.y !== undefined) fromY = latestAnim.to.y;
                                }
                                if (objAnimWithTargetPos) {
                                    if (objAnimWithTargetPos.to && objAnimWithTargetPos.to.x !== undefined) {
                                        fromX = objAnimWithTargetPos.to.x;
                                        fromY = objAnimWithTargetPos.to.y ?? fromY;
                                    } else if (objAnimWithTargetPos.waypoints && objAnimWithTargetPos.waypoints.length > 0) {
                                        const last = objAnimWithTargetPos.waypoints[objAnimWithTargetPos.waypoints.length - 1];
                                        fromX = last.x; fromY = last.y;
                                    } else if (objAnimWithTargetPos.bezier && objAnimWithTargetPos.bezier.length >= 4) {
                                        const last = objAnimWithTargetPos.bezier[3];
                                        fromX = last.x; fromY = last.y;
                                    }
                                }

                                const dx = fromX - primaryStartX;
                                const dy = fromY - primaryStartY;

                                let targetX = fromX;
                                let targetY = fromY;
                                if (effectiveType === 'direct' && stagedPoints[0]) {
                                    targetX = stagedPoints[0].x + dx;
                                    targetY = stagedPoints[0].y + dy;
                                } else if (effectiveType === 'bezier' && stagedPoints.length > 0) {
                                    // The curve's own endpoint, not the last
                                    // staged point: beyond four the extra
                                    // points are not part of the curve, and the
                                    // ghost was landing where nothing would.
                                    const end = toCubic(stagedPoints)?.[3] ?? stagedPoints[0];
                                    targetX = end.x + dx;
                                    targetY = end.y + dy;
                                } else if (effectiveType === 'waypoints' && stagedPoints.length > 0) {
                                    const lastPt = stagedPoints[stagedPoints.length - 1];
                                    targetX = lastPt.x + dx;
                                    targetY = lastPt.y + dy;
                                } else if (followedEnd) {
                                    // No per-object offset: a followed path is a
                                    // place, not a displacement, so everything
                                    // riding it ends on the same point.
                                    targetX = followedEnd.x;
                                    targetY = followedEnd.y;
                                }

                                const targetChanges = stagedAnimType === 'move'
                                    ? {}
                                    : stagedTargetChanges(stagedProps, stagedPropsTouched);

                                const ghostProps = {
                                    ...obj.props,
                                    ...targetChanges,
                                    x: targetX,
                                    y: targetY,
                                    // After the spreads, for the reason the engine
                                    // skips an authored target: when a move turns
                                    // the object, the heading owns the angle.
                                    // Measured from the drawn one, as the engine
                                    // measures it.
                                    ...(stagedHeading === null ? {} : {
                                        rotate: (obj.props.rotate ?? obj.baseProps?.rotate ?? 0) + stagedHeading,
                                    }),
                                    opacity: (stagedProps.opacity !== undefined && stagedPropsTouched.has('opacity')
                                        ? stagedProps.opacity
                                        : (obj.props.opacity ?? 1)) * 0.4,
                                    display: true,
                                    visible: true,
                                    locked: true,
                                };


                                // The preview pivots where the animation will.
                                // Computed through the same helper the engine
                                // uses, so what is staged and what plays cannot
                                // disagree about where the object ends up.
                                const ghostAnchor = stagedAnchor;
                                // Asked of the staged type rather than the
                                // effective one, because that is the question
                                // the commit asks: an anchor left over from an
                                // earlier choice of type must not steer a
                                // preview for a type that never showed the
                                // control.
                                if (ghostAnchor && isAnchorable(stagedAnimType)) {
                                    if (isPathAnimType(stagedAnimType)) {
                                        // A movement lands its anchor on the
                                        // staged point, so the body is drawn
                                        // short of it by exactly the anchor's
                                        // offset — the end-of-animation ride,
                                        // through the same vector the engine
                                        // rides.
                                        const vector = anchorRideVector(
                                            obj.type,
                                            ghostAnchor,
                                            ghostProps,
                                            getObjectSizeFromProps,
                                        );
                                        if (vector) {
                                            ghostProps.x -= vector.x;
                                            ghostProps.y -= vector.y;
                                        }
                                    } else {
                                        const shift = anchorShift(
                                            obj.type,
                                            ghostAnchor,
                                            obj.baseProps ?? obj.props,
                                            ghostProps,
                                            getObjectSizeFromProps,
                                        );
                                        if (shift) {
                                            ghostProps.x += shift.x;
                                            ghostProps.y += shift.y;
                                        }
                                    }
                                }

                                const findNodeInTree = (nodes: readonly SceneTreeNode[], id: string): SceneTreeNode | undefined => {
                                    for (const node of nodes) {
                                        if (node.obj.id === id) return node;
                                        const found = findNodeInTree(node.children, id);
                                        if (found) return found;
                                    }
                                    return undefined;
                                };
                                const treeNode: SceneTreeNode = findNodeInTree(sceneTree, obj.id) ?? { obj, children: [], maskObj: null };

                                return (
                                    <ObjectFrame key={`${obj.id}__ghost`} objectId={obj.id}>
                                        <GhostSceneNode node={treeNode} rootOverrideProps={ghostProps} />
                                    </ObjectFrame>
                                );
                            });
                    })()}

                    {/* Where the animation being edited will pivot. Edit mode
                        only: design mode shows no animation at all. */}
                    {editorMode === 'edit' && <AnchorMarker stageScale={stageSize.scale * zoom} />}

                    {isAuthoringMode(editorMode) && <SelectionMarquee stageScale={stageSize.scale * zoom} />}

                    {isAuthoringMode(editorMode) && projectSettings.showSnapGuides && (
                        <SnapGuideOverlay stageScale={stageSize.scale * zoom} />
                    )}

                    {/* Animation Path Editor — edits an animation's path, so it
                        has nothing to show in design mode. */}
                    {editorMode === 'edit' && <AnimationPathEditor stageScale={stageSize.scale * zoom} />}

                    {isAuthoringMode(editorMode) && <ShapePathEditor stageScale={stageSize.scale * zoom} />}



                    {isAuthoringMode(editorMode) && !useEditorStore.getState().editingShapeId && toolMode !== 'draw-shape' && toolMode !== 'edit-shape' && (
                        <TransformControls
                            selectedShapes={selectedShapes}
                            onTransform={handleTransform}
                        />
                    )}

                    {isAuthoringMode(editorMode) && <GradientDirectionOverlay stageScale={stageSize.scale * zoom} />}

                    {/* 3D Rotate Gizmo — last, so its rings take a grab ahead of
                        the transformer border they sit inside. */}
                    {isAuthoringMode(editorMode) && (
                        <PerspectiveGizmo stageScale={stageSize.scale * zoom} />
                    )}
                    </Group>
                </Layer>
            </Stage>

            {/* Renaming a scene, in HTML over the canvas.
                Konva has no text input of its own, and the alternative — a
                property field somewhere else in the editor — would put the name
                being typed far from the label it belongs to. Positioned from
                the same numbers the header is drawn with, so the two line up at
                any pan or zoom. */}
            {activeScene && renamingSceneId === activeScene.id && isAuthoringMode(editorMode) && (
                <input
                    autoFocus
                    defaultValue={activeScene.name}
                    onFocus={(e) => e.currentTarget.select()}
                    onBlur={(e) => commitSceneRename(activeScene.id, e.currentTarget.value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                            commitSceneRename(activeScene.id, e.currentTarget.value);
                        } else if (e.key === 'Escape') {
                            // Abandons the edit: blur would otherwise commit
                            // whatever had been typed by then.
                            setRenamingSceneId(null);
                        }
                        // Canvas shortcuts listen on the window, and Delete or
                        // Ctrl+D while typing a name must not reach them.
                        e.stopPropagation();
                    }}
                    className="absolute z-20 rounded-sm border border-white/20 bg-black/70 px-1 text-white outline-none"
                    style={{
                        left: stagePos.x + sceneX * effectiveScale,
                        top: stagePos.y + sceneY * effectiveScale - (SCENE_HEADER_HEIGHT + SCENE_HEADER_GAP),
                        height: SCENE_HEADER_HEIGHT,
                        // Wide enough to type into, but never wider than the
                        // canvas it labels.
                        width: Math.min(STAGE_WIDTH * effectiveScale, 240),
                        fontSize: 12,
                    }}
                />
            )}
        </div>
    );

}