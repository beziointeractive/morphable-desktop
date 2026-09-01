/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { create } from 'zustand';
import type {
    EditorMode,
    ToolMode
} from '@/types/editor';
import type { AnchorPoint } from '@/engine/Types';
import type { DragOffset } from '@/lib/interaction/dragOffset';
import { ObjectProps, TAnimationType } from '@/engine/Types';
import type { ObjectPathSpec, PathOrientation, TextAnimSpec } from '@/engine/Types';

/**
 * Which right-click menu is open.
 *
 * Names a surface and not just a panel, because the timeline offers two: its
 * track rows act on the object, its clips act on one animation. Everything that
 * can open a menu is mounted at once and they all read this one field, so
 * without the discriminator a right-click in the timeline would draw a menu in
 * the scene list as well.
 */
export type ContextMenuOwner = 'scene' | 'timeline-track' | 'timeline-item' | 'animation-card';
import { DEFAULT_TEXT_ANIM } from '@/lib/text/textAnimSpec';
import { DEFAULT_MOTION_BLUR_INTENSITY } from '@/lib/animation/motionBlur';
import type { ClipboardItem } from '@/engine/commands/PasteObjectsCommand';
import type { SnapGuide } from '@/lib/interaction/snapping';
import type { MarqueeRect as SelectionMarquee } from '@/lib/interaction/marquee';
import { useRuntimeStore } from './runtimeStore';
import { emptiedGroupIds } from '@/lib/scene/sceneTree';
import { useHistoryStore } from './historyStore';
import { useTimelineStore } from './timelineStore';
import { showsAnimations } from '@/lib/core/editorMode';
import { reorderForZ, type ZOrderMove } from '@/lib/scene/zOrder';
import {
    resolveClickSelection,
    resolveDrillPath,
    resolveEnteredPath,
    resolveHoverMembers,
} from '@/lib/interaction/groupSelection';
import { STAGING_MORPH_ID } from '@/lib/core/constants';
import { clipboardHasObjects, readObjectsFromClipboard, writeObjectsToClipboard } from '@/lib/scene/objectClipboard';
import {
    animationConfigFrom,
    clipboardHasAnimations,
    pasteableOnto,
    readAnimationsFromClipboard,
    serializeAnimation,
    writeAnimationsToClipboard,
} from '@/lib/animation/animationClipboard';
import { getDescendantIds } from '@/lib/scene/objectHierarchy';
import { needsPerspective } from '@/lib/animation/animCompatibility';
import { MIN_PATH_POINTS, getShapePaths, removeShapePoints } from '@/lib/shape/shape';
import { DISCRETE_EDIT, UpdatePropertyCommand } from '@/engine/commands/UpdatePropertyCommand';
// At module scope, not at the point of use. The dynamic imports these replace
// carried no reason, and the one place in the stores that states a reason —
// `runtimeStore.groupObjects` — names `lib/tauri` specifically, because it
// reaches for the webview's window object as it loads. A command module does
// not, and that same file imports five of them statically. What the deferral
// cost was real: every one of these actions only reached the history stack a
// microtask later, so two presses of a shortcut before the chunk resolved both
// read the state neither had changed yet.
import { BatchCommand } from '@/engine/Command';
import { DeleteObjectCommand } from '@/engine/commands/DeleteObjectCommand';
import { PasteObjectsCommand } from '@/engine/commands/PasteObjectsCommand';
import { ReorderObjectsCommand } from '@/engine/commands/ReorderObjectsCommand';
import { resolveEditScope, type EditContext, type EditScope } from '@/lib/interaction/editRouting';

/** Shared so an empty hover keeps a stable identity and re-renders nothing. */
const NO_MEMBERS: ReadonlySet<string> = Object.freeze(new Set<string>());

/** How a `move` animation interpolates between its start and end points. */
export type MoveSubType = 'direct' | 'waypoints' | 'bezier' | 'objectPath';

/** Snapshot of the current selection (objects + their animations) in clipboard form. */
function serializeSelection(): ClipboardItem[] {
    const { selectedIds } = useEditorStore.getState();
    const runtimeStore = useRuntimeStore.getState();
    const runtime = runtimeStore.runtime;
    if (selectedIds.length === 0 || !runtime) return [];

    // Selecting a group selects the group object alone, so a copy has to reach
    // down for its contents — otherwise pasting produces an empty group.
    const wanted = new Set(selectedIds);
    for (const id of selectedIds) {
        for (const descendantId of getDescendantIds(runtimeStore.objects, id)) wanted.add(descendantId);
    }
    const selectedObjects = runtimeStore.objects.filter(o => wanted.has(o.id));
    return selectedObjects.map(obj => ({
        sourceId: obj.id,
        type: obj.type,
        props: { ...obj.props },
        animations: runtime.getAllAnimations()
            .filter(a => a.objId === obj.id)
            .map(serializeAnimation)
    }));
}

interface EditorStore {
    editorMode: EditorMode;
    toolMode: ToolMode;

    selectedIds: string[];
    hoveredId: string | null;
    /**
     * The scene selected in the workspace, if any.
     *
     * Held apart from `selectedIds` because a scene is not an object: it has no
     * properties panel, no animations and no place in the object tree. The two
     * are mutually exclusive — selecting one clears the other — so that Delete
     * and the transform handles are never ambiguous about what they act on.
     */
    selectedSceneId: string | null;

    snapGuides: SnapGuide[];
    setSnapGuides: (guides: SnapGuide[]) => void;
    clearSnapGuides: () => void;

    isTransforming: boolean;

    /** Selects a scene in the workspace, clearing any object selection. */
    selectScene: (id: string | null) => void;

    setEditorMode: (mode: EditorMode) => void;
    setToolMode: (mode: ToolMode) => void;

    selectObject: (id: string, multi?: boolean) => void;
    /** Selection from a click on the canvas, where a group reads as one object. */
    selectFromCanvas: (id: string, multi?: boolean) => void;
    /** Drills into a group so its members can be picked individually. */
    enterGroup: (id: string) => void;
    /** Replaces (or extends) the selection with a resolved list of ids. */
    selectMany: (ids: string[], additive?: boolean) => void;
    /**
     * How far the current drag has carried the selection, or null when idle.
     *
     * A drag moves Konva nodes directly and only reaches the document when it
     * ends, so anything drawn from the document — the anchor marker — would
     * otherwise sit still until the user let go.
     */
    dragOffset: DragOffset | null;
    setDragOffset: (offset: DragOffset | null) => void;

    /**
     * The object being dragged out of the Scene panel, or null when idle.
     *
     * The panel's own drag is pointer-based and its state is local, so a drop
     * target in another panel has no way to see it. Mirrored here for the same
     * reason the dock keeps its drag in a store: the alternative is a second,
     * native drag layer racing the first on the same rows.
     */
    sceneDragObjectId: string | null;
    setSceneDragObjectId: (id: string | null) => void;

    /** Live rubber-band rectangle in canvas coordinates, or null when idle. */
    selectionMarquee: SelectionMarquee | null;
    setSelectionMarquee: (marquee: SelectionMarquee | null) => void;
    deselectObject: (id: string) => void;
    /**
     * Drops the object selection.
     *
     * Shape editing is a separate mode and is deliberately *not* cleared here —
     * `editingShapeId`, `toolMode` and the point selection survive, because an
     * undo and a programmatic deselect must not throw the user out of the tool
     * they are holding. Every caller that means a *full* reset pairs this with
     * `setEditingShapeId(null)` and `setToolMode('select')`; see `leaveScene`.
     */
    clearSelection: () => void;
    setHoveredId: (id: string | null) => void;
    /**
     * The chain of groups the canvas is currently editing inside of, outermost
     * first. A path rather than one id, because groups nest and a click has to
     * be able to reach an object several levels down one step at a time.
     */
    enteredGroupPath: string[];
    /** Everything a click would grab right now, for previewing it on hover. */
    hoveredMemberIds: ReadonlySet<string>;

    setIsTransforming: (transforming: boolean) => void;

    animationPanelOpen: boolean;
    setAnimationPanelOpen: (open: boolean) => void;
    stagedAnimType: TAnimationType;
    /**
     * The anchor for the animation being staged.
     *
     * Kept here beside `stagedAnimType` rather than in `stagedProps`, which is
     * a bag of `ObjectProps`: an anchor belongs to the animation, not to the
     * object. The viewport reads it too, to preview the pivot before the
     * animation exists.
     */
    stagedAnchor: AnchorPoint | undefined;
    setStagedAnchor: (anchor: AnchorPoint | undefined) => void;
    /**
     * The text animation being staged.
     *
     * Beside `stagedAnchor` and for the same reason: `stagedProps` is a bag of
     * `ObjectProps`, and a text animation's spec belongs to the animation.
     */
    stagedTextAnim: TextAnimSpec;
    setStagedTextAnim: (spec: TextAnimSpec) => void;
    /**
     * The shape sub-path a staged `objectPath` move will follow, once picked.
     *
     * Null until both the shape and one of its sub-paths are chosen, which is
     * what the Add button reads: half a reference cannot be animated.
     */
    stagedObjectPath: ObjectPathSpec | null;
    setStagedObjectPath: (spec: ObjectPathSpec | null) => void;
    /** Whether the staged move turns the object to face the way it travels. */
    stagedOrientation: PathOrientation;
    setStagedOrientation: (orientation: PathOrientation) => void;
    /** Whether the staged move smears the object along its direction of travel. */
    stagedMotionBlur: boolean;
    setStagedMotionBlur: (enabled: boolean) => void;
    /** How hard it smears, 0-100. Kept while the switch is off, as the value it reopens on. */
    stagedMotionBlurIntensity: number;
    setStagedMotionBlurIntensity: (intensity: number) => void;
    setStagedAnimType: (type: TAnimationType) => void;
    moveSubType: MoveSubType;
    setMoveSubType: (subType: MoveSubType) => void;
    stagedPoints: { x: number; y: number }[];
    setStagedPoints: (points: { x: number; y: number }[]) => void;
    updateStagedPoint: (index: number, x: number, y: number) => void;
    removeStagedPoint: (index: number) => void;
    stagedProps: Partial<ObjectProps>;
    /**
     * Which staged properties the user has actually edited.
     *
     * The bag is seeded with the object's whole current transform on every
     * open, so its keys say nothing about intent — and the commit spread all of
     * them, handing the engine eight properties to own when the user had
     * changed one. A value diff cannot stand in for this: retyping the value
     * something already has is a real instruction and looks identical to never
     * having touched the field.
     */
    stagedPropsTouched: ReadonlySet<keyof ObjectProps>;
    setStagedProps: (props: Partial<ObjectProps>) => void;
    updateStagedProp: <K extends keyof ObjectProps>(key: K, value: ObjectProps[K]) => void;
    selectGroup: (groupId: string) => void;
    pathEditingAnimId: string | null;
    setPathEditingAnimId: (animId: string | null) => void;

    editingShapeId: string | null;
    setEditingShapeId: (id: string | null) => void;
    activePathIndex: number;
    setActivePathIndex: (index: number) => void;
    mouseStagePos: { x: number; y: number } | null;
    setMouseStagePos: (pos: { x: number; y: number } | null) => void;
    activeShapePointIndex: number | null;
    setActiveShapePointIndex: (index: number | null) => void;
    selectedShapePointIndices: number[];
    toggleShapePointSelection: (index: number) => void;
    activeShapeControlHandle: 'cp1' | 'cp2' | null;
    setActiveShapeControlHandle: (handle: 'cp1' | 'cp2' | null) => void;
    morphEditingAnimId: string | null;
    setMorphEditingAnimId: (animId: string | null) => void;
    startMorphEditing: (animId: string | typeof STAGING_MORPH_ID, targetShapeId?: string | null) => void;
    stopMorphEditing: () => void;

    /**
     * Whether the system clipboard currently holds objects.
     *
     * A cached answer, because reading the clipboard is asynchronous and a menu
     * item has to know whether to grey itself out at the moment it renders. It
     * is refreshed when a context menu opens; the keyboard path reads the
     * clipboard directly and never consults this.
     */
    canPaste: boolean;
    /**
     * Whether the clipboard holds animations rather than objects.
     *
     * Separate from `canPaste` because it is the same system clipboard: copying
     * an animation replaces whatever objects were on it, so at most one of these
     * two is ever true and each menu has to know which.
     */
    canPasteAnimation: boolean;
    refreshCanPaste: () => Promise<void>;
    copySelected: () => Promise<void>;
    pasteSelected: () => Promise<void>;
    duplicateSelected: () => void;
    deleteSelected: () => void;
    /**
     * Removes exactly these objects, and any group they leave holding nothing.
     *
     * Separate from `deleteSelected` because the scene panel's per-row delete
     * acts on the row under the pointer rather than on the selection, and used
     * to reach `DeleteObjectCommand` directly — skipping the group cleanup that
     * every other way of deleting performs.
     */
    deleteObjects: (ids: readonly string[]) => void;
    /**
     * Restacks the selected objects among their siblings.
     *
     * Here rather than in the menu because the keyboard reaches the same four
     * moves, and a second copy of "work out the order, push a command" would be
     * one of them silently drifting from the other.
     */
    reorderSelected: (move: ZOrderMove) => void;

    copyAnimations: (animationIds: string[]) => Promise<void>;
    pasteAnimations: (targetObjectId: string) => Promise<void>;
    duplicateAnimation: (animationId: string) => void;

    /**
     * Where the user is working, which is what decides whether an edit command
     * means the selected objects or the focused animation.
     */
    focusContext: EditContext;
    setFocusContext: (context: EditContext) => void;
    /** What Copy, Paste, Duplicate and Delete would act on right now. */
    resolveScope: () => EditScope;

    copyFocused: () => Promise<void>;
    pasteFocused: () => Promise<void>;
    duplicateFocused: () => void;
    deleteFocused: () => void;
    renameFocused: () => void;
    /**
     * The object or animation whose name is being typed, or null.
     *
     * One field for both, because an id names exactly one of them and the
     * field is drawn wherever that thing is listed — so a rename asked for
     * from the canvas, the timeline or a menu all arrive at the same input.
     */
    renamingId: string | null;
    beginRename: (id: string) => void;
    endRename: () => void;
    /**
     * What the Timeline's filter box holds; empty shows every row.
     *
     * Kept here because the box is drawn by the dock in the tab strip and the
     * rows it narrows are drawn by the panel body: two trees, neither inside
     * the other, so there is nowhere between them to hold it.
     */
    timelineSearch: string;
    setTimelineSearch: (query: string) => void;
    /** Takes the selected path points out. False when there were none to take. */
    deleteShapePoints: () => boolean;

    contextMenu: { x: number; y: number; visible: boolean; owner: ContextMenuOwner } | null;
    setContextMenu: (menu: { x: number; y: number; visible: boolean; owner: ContextMenuOwner } | null) => void;
}

/**
 * Everything staged for an animation that has not been committed yet.
 *
 * A function rather than a constant, because two of these are fresh objects and
 * a shared one would be mutated by whoever got it first.
 *
 * One list, because it was five. Every selection path cleared four fields —
 * points, props, the text spec and the path being edited — and the other five
 * were reset in exactly one place, when the animation panel closes. So staging
 * a move for one object with Motion Blur on and then clicking another left the
 * switch on, and the next animation committed on the second object carried the
 * first one's intensity. Same for a chosen Object Path guide, the orientation
 * and the anchor: all of them name or describe the object they were staged
 * against, and none of them survives it.
 */
function clearedStaging() {
    return {
        stagedPoints: [],
        stagedProps: {},
        stagedPropsTouched: new Set<keyof ObjectProps>(),
        stagedTextAnim: { ...DEFAULT_TEXT_ANIM },
        pathEditingAnimId: null,
        stagedObjectPath: null,
        stagedOrientation: 'global' as const,
        stagedMotionBlur: false,
        stagedMotionBlurIntensity: DEFAULT_MOTION_BLUR_INTENSITY,
        stagedAnchor: undefined,
    };
}

export const useEditorStore = create<EditorStore>((set, get) => ({
    editingShapeId: null,
    setEditingShapeId: (id) => set((state) => ({
        editingShapeId: id,
        selectedIds: id ? [id] : state.selectedIds,
        activePathIndex: id !== state.editingShapeId ? 0 : state.activePathIndex,
        activeShapePointIndex: id !== state.editingShapeId ? null : state.activeShapePointIndex,
        selectedShapePointIndices: id !== state.editingShapeId ? [] : state.selectedShapePointIndices,
    })),
    activePathIndex: 0,
    setActivePathIndex: (index) => set({ activePathIndex: index }),
    mouseStagePos: null,
    setMouseStagePos: (pos) => set({ mouseStagePos: pos }),
    activeShapePointIndex: null,
    setActiveShapePointIndex: (index) => set({ activeShapePointIndex: index, selectedShapePointIndices: index !== null ? [index] : [] }),
    selectedShapePointIndices: [],
    toggleShapePointSelection: (index) => set((state) => {
        const current = state.selectedShapePointIndices;
        if (current.includes(index)) {
            const next = current.filter(i => i !== index);
            return {
                selectedShapePointIndices: next,
                activeShapePointIndex: next.length > 0 ? next[next.length - 1] : null,
            };
        }
        return {
            selectedShapePointIndices: [...current, index],
            activeShapePointIndex: index,
        };
    }),
    activeShapeControlHandle: null,
    setActiveShapeControlHandle: (handle) => set({ activeShapeControlHandle: handle }),
    morphEditingAnimId: null,
    setMorphEditingAnimId: (animId) => set({ morphEditingAnimId: animId }),
    startMorphEditing: (animId, targetShapeId) => {
        const selectedId = targetShapeId || get().editingShapeId || get().selectedIds[0] || null;
        set({
            morphEditingAnimId: animId,
            editingShapeId: selectedId,
            toolMode: 'edit-shape',
            ...(selectedId && !get().selectedIds.includes(selectedId) ? { selectedIds: [selectedId] } : {})
        });
    },
    stopMorphEditing: () => {
        set({
            morphEditingAnimId: null,
            editingShapeId: null,
            toolMode: 'select'
        });
    },
    editorMode: 'edit',
    toolMode: 'select',
    selectedIds: [],
    hoveredId: null,
    selectedSceneId: null,
    selectScene: (id) => {
        // An object selection and a scene selection would compete for the
        // transform handles and for Delete, so only one can stand.
        set({ selectedSceneId: id, ...(id ? { selectedIds: [], hoveredId: null } : {}) });
    },
    canPaste: false,
    canPasteAnimation: false,
    focusContext: 'canvas',
    contextMenu: null,
    setContextMenu: (menu) => {
        set({ contextMenu: menu });
        // Another application — or another editor window — may have replaced the
        // clipboard since the last look, so the Paste item is re-checked each
        // time a menu is summoned rather than trusted from an earlier copy.
        if (menu?.visible) void get().refreshCanPaste();
    },
    snapGuides: [],
    setSnapGuides: (guides) => set({ snapGuides: guides }),
    clearSnapGuides: () => set({ snapGuides: [] }),
    isTransforming: false,
    animationPanelOpen: false,
    stagedAnimType: 'move',
    stagedAnchor: undefined,
    setStagedAnchor: (anchor) => set({ stagedAnchor: anchor }),
    stagedTextAnim: { ...DEFAULT_TEXT_ANIM },
    setStagedTextAnim: (spec) => set({ stagedTextAnim: spec }),
    stagedObjectPath: null,
    setStagedObjectPath: (spec) => set({ stagedObjectPath: spec }),
    stagedOrientation: 'global',
    setStagedOrientation: (orientation) => set({ stagedOrientation: orientation }),
    stagedMotionBlur: false,
    setStagedMotionBlur: (enabled) => set({ stagedMotionBlur: enabled }),
    stagedMotionBlurIntensity: DEFAULT_MOTION_BLUR_INTENSITY,
    setStagedMotionBlurIntensity: (intensity) => set({ stagedMotionBlurIntensity: intensity }),
    moveSubType: 'direct',
    stagedPoints: [],
    stagedProps: {},
    stagedPropsTouched: new Set<keyof ObjectProps>(),
    pathEditingAnimId: null,

    setAnimationPanelOpen: (open) => set((state) => {
        if (state.animationPanelOpen === open) return state;
        return {
            animationPanelOpen: open,
            // Reset staging values when closing the panel. Preserves stagedAnimType
            // and moveSubType so opening an animation type from the menu or selecting
            // an object is not clobbered on mount/tab activation.
            ...(!open ? clearedStaging() : {})
        };
    }),
    setStagedAnimType: (type) => set({ stagedAnimType: type, stagedPoints: [] }),
    setMoveSubType: (subType) => set({ moveSubType: subType, stagedPoints: [] }),
    setStagedPoints: (points) => set({ stagedPoints: points }),
    // Re-seeding forgets what was touched, which is the same event: the bag
    // being replaced wholesale is exactly when nothing in it is the user's yet.
    setStagedProps: (props) => set({ stagedProps: props, stagedPropsTouched: new Set() }),
    setPathEditingAnimId: (animId) => set({ pathEditingAnimId: animId }),
    updateStagedProp: (key, value) => {
        set((state) => ({
            stagedProps: {
                ...state.stagedProps,
                [key]: value
            },
            stagedPropsTouched: new Set(state.stagedPropsTouched).add(key),
        }));
    },
    updateStagedPoint: (index, x, y) => {
        // A cleared number box parses to NaN, and a NaN that reaches here is
        // written into the waypoint, committed into the animation, and saved.
        // Guarded at the store rather than at each input, because there are six
        // of them and the next one added would have to remember.
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;

        const points = [...get().stagedPoints];
        if (points[index]) {
            points[index] = { x, y };
            set({ stagedPoints: points });
        }
    },
    removeStagedPoint: (index) => {
        const points = [...get().stagedPoints];
        points.splice(index, 1);
        set({ stagedPoints: points });
    },

    setEditorMode: (mode) => {
        set({ editorMode: mode });
        // Don't clear selectedIds when switching to preview — EditorLayer hides
        // itself in preview mode so there is no visual artefact, and keeping the
        // IDs lets the Transformer re-attach immediately when returning to edit.
        if (mode === 'preview') {
            set({ hoveredId: null });
        }

        // Design mode shows the authored baseline and every other mode shows the
        // playhead, so the runtime is told which of the two to evaluate. Done
        // here rather than in a viewport effect because the answer has to be
        // true of the scene itself, not of anything that happens to be rendering.
        const animated = showsAnimations(mode);
        const { runtime } = useRuntimeStore.getState();
        if (runtime) {
            runtime.setAnimationsSuppressed(!animated);
            useRuntimeStore.getState().refreshObjects();
            useRuntimeStore.getState().refreshAnimations();
        }

        if (!animated) {
            // Nothing would move, so a running playback would only advance the
            // playhead against a scene that cannot answer it.
            const timeline = useTimelineStore.getState();
            if (timeline.playing) {
                timeline.pause();
                runtime?.pauseAll();
            }
            // Both of these edit an animation through the viewport, and design
            // mode is not showing animations at all.
            if (get().morphEditingAnimId) get().stopMorphEditing();
            if (get().pathEditingAnimId) set({ pathEditingAnimId: null });
        }
    },

    setToolMode: (mode) => {
        set({ toolMode: mode });
        if (mode !== 'select' && mode !== 'edit-shape' && mode !== 'draw-shape') {
            set({ selectedIds: [], hoveredId: null, pathEditingAnimId: null });
        }
    },

    selectObject: (id, multi = false) => {
        // Picking an object gives up any scene selection: the two share the
        // transform handles and the Delete key.
        if (get().selectedSceneId) set({ selectedSceneId: null });
        const { selectedIds } = get();
        const runtimeStore = useRuntimeStore.getState();

        const isSameSingleSelection = !multi && selectedIds.length === 1 && selectedIds[0] === id;

        if (multi) {
            if (selectedIds.includes(id)) {
                set({
                    selectedIds: selectedIds.filter(sid => sid !== id),
                    ...(isSameSingleSelection ? {} : clearedStaging())
                });
            } else {
                set({
                    selectedIds: [...selectedIds, id],
                    stagedPoints: [],
                    stagedProps: {}, stagedTextAnim: { ...DEFAULT_TEXT_ANIM },
                    pathEditingAnimId: null
                });
            }
        } else {
            set({
                selectedIds: [id],
                ...(isSameSingleSelection ? {} : clearedStaging())
            });
        }

        // Sync with runtimeStore (primary selection).
        //
        // Whatever is left, never the object that was just acted on. Shift-click
        // on something already selected *removes* it, and this used to name it
        // as the primary anyway — `runtimeStore` then saw an id that was no
        // longer in the list and called straight back in without `multi`, which
        // collapsed the whole selection onto the one object the user had asked
        // to drop.
        const remaining = get().selectedIds;
        const primary = remaining.length > 0
            ? runtimeStore.objects.find(o => o.id === remaining[0]) ?? null
            : null;

        if (runtimeStore.selectedObject?.id !== primary?.id) {
            runtimeStore.setSelectedObject(primary);
        }
    },

    enteredGroupPath: [],
    hoveredMemberIds: NO_MEMBERS,
    selectionMarquee: null,
    dragOffset: null,
    setDragOffset: (offset) => set({ dragOffset: offset }),
    sceneDragObjectId: null,
    // Always clears the consumed flag: a drag that ends without the panel
    // hearing about it would otherwise leave the next one reverting itself.
    setSceneDragObjectId: (id) => set({ sceneDragObjectId: id }),

    setSelectionMarquee: (marquee) => set({ selectionMarquee: marquee }),

    selectMany: (ids, additive = false) => {
        const { selectedIds } = get();
        const runtimeStore = useRuntimeStore.getState();

        // Shift-dragging over nothing should leave the selection as it was,
        // while dragging over nothing on its own clears it.
        const nextIds = additive
            ? [...selectedIds, ...ids.filter(id => !selectedIds.includes(id))]
            : ids;

        set({ selectedIds: nextIds, ...clearedStaging() });

        const primary = runtimeStore.objects.find(o => o.id === nextIds[0]) ?? null;
        if (runtimeStore.selectedObject?.id !== primary?.id) {
            runtimeStore.setSelectedObject(primary);
        }
    },

    selectFromCanvas: (id, multi = false) => {
        const { enteredGroupPath } = get();
        const objects = useRuntimeStore.getState().objects;
        const [target] = resolveClickSelection(objects, id, enteredGroupPath);

        set({ enteredGroupPath: resolveEnteredPath(objects, id, enteredGroupPath) });
        get().selectObject(target, multi);
    },

    enterGroup: (id) => {
        const objects = useRuntimeStore.getState().objects;
        const path = resolveDrillPath(objects, id, get().enteredGroupPath);
        set({ enteredGroupPath: path });

        // Selecting the object that was double-clicked, resolved through the
        // new path: one level down that may still be a group rather than the
        // object itself.
        const [target] = resolveClickSelection(objects, id, path);
        get().selectObject(target, false);
    },

    selectGroup: (groupId) => {
        // The group is an object, so this is an ordinary selection; the
        // transformer then attaches to its container node and the subtree moves
        // as one.
        get().selectObject(groupId, false);
    },

    deselectObject: (id) => {
        const { selectedIds } = get();
        set({ selectedIds: selectedIds.filter(sid => sid !== id), ...clearedStaging() });
    },

    clearSelection: () => {
        set({
            selectedIds: [],
            selectedSceneId: null,
            hoveredId: null,
            enteredGroupPath: [],
            hoveredMemberIds: NO_MEMBERS,
            selectionMarquee: null,
            stagedPoints: [],
            stagedProps: {}, stagedTextAnim: { ...DEFAULT_TEXT_ANIM },
            pathEditingAnimId: null,
        });

        // Sync with runtimeStore
        const runtimeStore = useRuntimeStore.getState();
        if (runtimeStore.selectedObject) {
            runtimeStore.setSelectedObject(null);
        }
    },

    setHoveredId: (id) => {
        // The highlight previews what a click would select, so it is resolved
        // once here rather than by every object scanning the scene on render.
        const members = resolveHoverMembers(useRuntimeStore.getState().objects, id, get().enteredGroupPath);
        set({ hoveredId: id, hoveredMemberIds: members.length > 0 ? new Set(members) : NO_MEMBERS });
    },

    setIsTransforming: (transforming) => {
        set({ isTransforming: transforming });
    },

    refreshCanPaste: async () => {
        try {
            // Both, because the two share one clipboard: a stale `true` on the
            // other one leaves an enabled menu item that does nothing.
            const [objects, animations] = await Promise.all([
                clipboardHasObjects(),
                clipboardHasAnimations(),
            ]);
            set({ canPaste: objects, canPasteAnimation: animations });
        } catch (error) {
            console.error('[EditorStore] Clipboard check failed:', error);
            set({ canPaste: false, canPasteAnimation: false });
        }
    },

    copySelected: async () => {
        const serialized = serializeSelection();
        if (serialized.length === 0) return;

        try {
            await writeObjectsToClipboard(serialized);
            set({ canPaste: true, canPasteAnimation: false });
        } catch (error) {
            console.error('[EditorStore] Copy failed:', error);
        }
    },

    pasteSelected: async () => {
        try {
            const items = await readObjectsFromClipboard();
            // The clipboard holds something else — a paste is a no-op rather
            // than an error, exactly as it is in any other application.
            if (!items || items.length === 0) {
                set({ canPaste: false });
                return;
            }

            useHistoryStore.getState().executeCommand(new PasteObjectsCommand(items, false));
            set({ canPaste: true, canPasteAnimation: false });
        } catch (error) {
            console.error('[EditorStore] Paste failed:', error);
        }
    },

    duplicateSelected: () => {
        const serialized = serializeSelection();
        if (serialized.length === 0) return;

        useHistoryStore.getState().executeCommand(new PasteObjectsCommand(serialized, true));
    },

    setFocusContext: (context) => {
        if (get().focusContext !== context) set({ focusContext: context });
    },

    /**
     * A timeline clip's id is its animation's id, so the timeline's selection is
     * also what the animation panel treats as the focused card — one notion of
     * "the animation being worked on", shared, rather than two that disagree.
     */
    resolveScope: () => {
        const { selectedItemIds, selectedItemId } = useTimelineStore.getState();
        const ids = selectedItemIds.length > 0 ? selectedItemIds : (selectedItemId ? [selectedItemId] : []);
        const runtime = useRuntimeStore.getState().runtime;
        return resolveEditScope({
            context: get().focusContext,
            hasObjects: get().selectedIds.length > 0,
            // Checked against the runtime, not merely non-null: an id left over
            // from an animation that has since been deleted would route Delete
            // at nothing and silently swallow the key.
            hasAnimation: ids.length > 0 && !!runtime?.getAllAnimations().some(a => ids.includes(a.id)),
        });
    },

    copyFocused: async () => {
        const { resolveScope, copySelected, copyAnimations } = get();
        if (resolveScope() === 'objects') return copySelected();
        const { selectedItemIds, selectedItemId } = useTimelineStore.getState();
        const ids = selectedItemIds.length > 0 ? selectedItemIds : (selectedItemId ? [selectedItemId] : []);
        if (ids.length > 0) await copyAnimations(ids);
    },

    pasteFocused: async () => {
        const { resolveScope, pasteSelected, pasteAnimations, selectedIds } = get();
        if (resolveScope() === 'objects') return pasteSelected();

        // Onto the focused animation's own object, so a paste lands beside what
        // the user was looking at rather than wherever the selection happens to be.
        const focusedId = useTimelineStore.getState().selectedItemId;
        const owner = useRuntimeStore.getState().runtime
            ?.getAllAnimations().find(a => a.id === focusedId)?.objId;
        const target = owner ?? selectedIds[0];
        if (target) await pasteAnimations(target);
    },

    duplicateFocused: () => {
        const { resolveScope, duplicateSelected, duplicateAnimation } = get();
        if (resolveScope() === 'objects') return duplicateSelected();
        const { selectedItemIds, selectedItemId } = useTimelineStore.getState();
        const ids = selectedItemIds.length > 0 ? selectedItemIds : (selectedItemId ? [selectedItemId] : []);
        if (ids.length > 0) {
            ids.forEach(id => duplicateAnimation(id));
        }
    },

    deleteFocused: () => {
        // Asked before the surface routing below, because editing a path is a
        // mode rather than a panel: while it is on, the canvas is working on
        // points and Delete takes points out of the shape rather than taking
        // the shape out of the scene. Only Delete has a meaning at that level,
        // which is why this sits here and not in the routing table.
        if (get().deleteShapePoints()) return;

        const { resolveScope, deleteSelected } = get();
        if (resolveScope() === 'objects') return deleteSelected();
        const { selectedItemIds, selectedItemId } = useTimelineStore.getState();
        const ids = selectedItemIds.length > 0 ? selectedItemIds : (selectedItemId ? [selectedItemId] : []);
        if (ids.length > 0) {
            ids.forEach(id => {
                useRuntimeStore.getState().removeAnimation(id);
            });
            useTimelineStore.getState().setSelectedItems([]);
        }
    },

    renameFocused: () => {
        const { resolveScope, selectedIds, beginRename } = get();
        if (resolveScope() === 'objects') {
            // One at a time: a name belongs to one thing, and there is no
            // sensible answer for what typing one would do to five of them.
            if (selectedIds.length === 1) beginRename(selectedIds[0]);
            return;
        }
        const focusedId = useTimelineStore.getState().selectedItemId;
        if (focusedId) beginRename(focusedId);
    },

    renamingId: null,

    beginRename: (id) => {
        const owner = useRuntimeStore.getState().runtime
            ?.getAllAnimations().find(anim => anim.id === id)?.objId;
        // Renaming an animation from a timeline clip: its card is where the
        // field is drawn, and the panel only lists the selected object's cards.
        if (owner && !get().selectedIds.includes(owner)) get().selectObject(owner, false);
        set({ renamingId: id });
    },

    endRename: () => set({ renamingId: null }),

    timelineSearch: '',

    setTimelineSearch: (query) => set({ timelineSearch: query }),

    deleteShapePoints: () => {
        const {
            editingShapeId, morphEditingAnimId, toolMode,
            activePathIndex, selectedShapePointIndices, selectedIds,
        } = get();

        // The tool modes count alongside an open editor: a path being drawn has
        // points worth taking out before anything has been committed.
        const editingPath = editingShapeId !== null
            || toolMode === 'edit-shape'
            || toolMode === 'draw-shape';
        if (!editingPath || selectedShapePointIndices.length === 0) return false;
        // Refused while a morph target is being edited, as adding and removing
        // sub-paths already is: the two ends of a morph are matched point for
        // point, and taking one out of a target alone unpicks the pairing.
        if (morphEditingAnimId) return false;

        const targetId = editingShapeId ?? selectedIds[0];
        const obj = targetId
            ? useRuntimeStore.getState().objects.find(o => o.id === targetId)
            : undefined;
        if (!obj || obj.type !== 'shape') return false;

        const paths = getShapePaths(obj.props);
        const index = Math.max(0, Math.min(activePathIndex, paths.length - 1));
        const active = paths[index];
        if (!active) return false;

        const remaining = removeShapePoints(active.pathPoints, selectedShapePointIndices);
        if (!remaining) return false;

        // A sub-path emptied past what a path can be drawn from goes with its
        // points — unless it is the only one, where taking it out would leave a
        // shape object with nothing to be.
        const updated = remaining.length >= MIN_PATH_POINTS
            ? paths.map((path, at) => at === index ? { ...path, pathPoints: remaining } : path)
            : paths.length > 1 ? paths.filter((_, at) => at !== index)
                : null;
        if (!updated) return false;

        useHistoryStore.getState().executeCommand(new UpdatePropertyCommand(
            obj.id,
            { paths, pathPoints: paths[0].pathPoints },
            { paths: updated, pathPoints: updated[0].pathPoints },
            DISCRETE_EDIT,
        ));
        set({
            selectedShapePointIndices: [],
            activeShapePointIndex: null,
            activePathIndex: Math.min(index, updated.length - 1),
        });
        return true;
    },

    copyAnimations: async (animationIds) => {
        const runtime = useRuntimeStore.getState().runtime;
        if (!runtime) return;

        const wanted = new Set(animationIds);
        const serialized = runtime.getAllAnimations()
            .filter(anim => wanted.has(anim.id))
            .map(serializeAnimation);
        if (serialized.length === 0) return;

        try {
            await writeAnimationsToClipboard(serialized);
            set({ canPaste: false, canPasteAnimation: true });
        } catch (error) {
            console.error('[EditorStore] Animation copy failed:', error);
        }
    },

    pasteAnimations: async (targetObjectId) => {
        try {
            const stored = await readAnimationsFromClipboard();
            // The clipboard holds something else — a no-op rather than an error,
            // exactly as a paste is in any other application.
            if (!stored || stored.length === 0) {
                set({ canPasteAnimation: false });
                return;
            }

            const runtimeStore = useRuntimeStore.getState();
            const target = runtimeStore.objects.find(obj => obj.id === targetObjectId);
            if (!target) return;

            // Nothing the target cannot take. A partial paste is refused
            // outright rather than landing the half that fits: the module this
            // comes from states the same rule for objects, and a paste that
            // silently drops half of what was copied leaves a document the user
            // did not ask for under one undo entry, with nothing saying which
            // half arrived.
            const usable = pasteableOnto(target.type, stored);
            // And the one rule that depends on how the target is set up rather
            // than on what kind of thing it is. `pasteableOnto` is given a type
            // on purpose, so the state question is asked here, where the object
            // is in hand — a 3D turn pasted onto an object that is not in 3D
            // would drive angles the renderer clamps away.
            const wants3D = stored.some(anim => needsPerspective(anim.type));
            if (usable.length !== stored.length
                || (wants3D && target.props.perspectiveEnabled !== true)) {
                set({ canPasteAnimation: false });
                return;
            }

            // Timing is kept as copied. An animation carries when it happens as
            // much as what it does, so transferring one to another object and
            // having it land somewhere else in time would not be a copy.
            runtimeStore.addAnimations(usable.map(anim => animationConfigFrom(target, anim)));
            set({ canPasteAnimation: true });
        } catch (error) {
            console.error('[EditorStore] Animation paste failed:', error);
        }
    },

    duplicateAnimation: (animationId) => {
        const runtimeStore = useRuntimeStore.getState();
        const runtime = runtimeStore.runtime;
        if (!runtime) return;

        const source = runtime.getAllAnimations().find(anim => anim.id === animationId);
        if (!source) return;
        const target = runtimeStore.objects.find(obj => obj.id === source.objId);
        if (!target) return;

        // Placed after the original rather than on top of it. Two identical
        // animations at the same delay fold to whichever is applied last, so the
        // copy would do nothing visible and sit hidden under the bar it came
        // from — a duplicate you cannot find is worse than no duplicate.
        const stored = serializeAnimation(source);
        runtimeStore.addAnimations([
            animationConfigFrom(target, stored, source.delay + source.duration),
        ]);
    },

    reorderSelected: (move) => {
        const { selectedIds } = get();
        const objects = useRuntimeStore.getState().objects;
        const order = reorderForZ(objects, selectedIds, move);
        // Null means the selection is already where the move would put it. No
        // command, so Ctrl+Z still undoes whatever the user last actually did.
        if (!order) return;

        const previous = objects.map(obj => obj.id);
        useHistoryStore.getState().executeCommand(new ReorderObjectsCommand(previous, order));
    },

    deleteSelected: () => {
        get().deleteObjects(get().selectedIds);
    },

    deleteObjects: (ids) => {
        if (ids.length === 0) return;

        // A group whose last member goes with this delete goes with it.
        // Appended after, so `BatchCommand.undo` — which replays in reverse —
        // restores the group before the members that need it back.
        const objects = useRuntimeStore.getState().objects;
        const doomed = [...ids, ...emptiedGroupIds(objects, { removed: ids })];
        const batch = new BatchCommand("Delete Objects",
            doomed.map(id => new DeleteObjectCommand(id)));
        useHistoryStore.getState().executeCommand(batch);

        // Only when it names something that has just gone: this path also
        // serves a row delete, which acts on whatever the pointer is over
        // rather than on what the user has selected.
        if (get().selectedIds.some(id => doomed.includes(id))) get().clearSelection();
    },
}));
