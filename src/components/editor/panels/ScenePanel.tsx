/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useState, useEffect, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Button } from '@/components/ui/button';
import { SearchInput } from '@/components/ui/search-input';
import { Panel, PanelBadge, PanelContent } from '@/components/ui/panel';
import { useRuntimeStore } from '@/stores/runtimeStore';
import { useEditorStore } from '@/stores/editorStore';
import { Trash2, Eye, EyeOff, Lock, Unlock, Square, Circle, Type, ImageIcon, FileImage, VideoIcon, FolderPlus, UnfoldVertical, Volume2, ChevronDown, ChevronRight, SquareDashed, Shapes } from 'lucide-react';
import { cn } from '@/lib/core/utils';
import { useHistoryStore } from '@/stores/historyStore';
import { UpdatePropertyCommand, UpdateMultiplePropertiesCommand, DISCRETE_EDIT } from '@/engine/commands/UpdatePropertyCommand';
import { BatchCommand, type Command } from '@/engine/Command';
import type { SceneObject } from '@/engine/Types';
import { DeleteObjectCommand } from '@/engine/commands/DeleteObjectCommand';
import { ReorderObjectsCommand } from '@/engine/commands/ReorderObjectsCommand';
import { buildSceneTree, emptiedGroupIds, filterSceneTree, sceneRowLabel, type SceneTreeNode } from '@/lib/scene/sceneTree';
import { leaveScene } from '@/engine/commands/refreshEditor';
import { DndContext, DragOverlay, PointerSensor, closestCenter, useSensor, useSensors } from '@dnd-kit/core';
import type { DragEndEvent, DragMoveEvent, DragStartEvent } from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { INDENT_STEP, projectDrop, resolveSceneDrop } from '@/lib/scene/sceneReorder';
import type { DropRow } from '@/lib/scene/sceneReorder';
import { RenameField } from './RenameField';

/**
 * How a row looks while it is being carried.
 *
 * One string for both row kinds, because an object and a group are the same
 * gesture and looked it before the overlay drew either of them.
 *
 * Opaque, and at full strength. This used to be a 40% tint of the accent, which
 * was right while the styling marked the row *leaving* its slot — but the row it
 * marks now is the one under the pointer, and a ghosted label is unreadable
 * against a dark theme. The surface is the same one a selected row uses, so it
 * follows the theme and covers whatever it is dragged over; the dashed border is
 * what says it is in flight.
 *
 * The foreground is named rather than inherited. A row in the list inherits its
 * colour down the panel; the overlay hangs off the editor's root, where the only
 * colour to inherit is the one `body` was given — and `body` sits outside the
 * theme class, so that colour is the light palette's and the label came out
 * black. `accent-foreground` is the pairing the surface asks for anyway.
 */
const DRAGGED_ROW = 'border-dashed border-primary border-2 bg-accent text-accent-foreground';

interface GroupHeaderProps {
  /** The group object itself — its name, lock and visibility are its own. */
  group: SceneObject;
  /** Its direct children, for the lock and eye toggles to apply down. */
  selectedIds?: string[];
  isSelected?: boolean;
  selectGroup: (gid: string) => void;
  ungroupObjects: (ids: string[]) => void;
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
  onClick?: (e: React.MouseEvent) => void;
  /** Drawn as the row being carried, rather than as one sitting in the list. */
  isDragging?: boolean;
}

function GroupHeader({
  group,
  selectedIds,
  isSelected: propsIsSelected,
  selectGroup,
  ungroupObjects,
  isCollapsed,
  onToggleCollapse,
  onContextMenu,
  onClick,
  isDragging,
}: GroupHeaderProps) {
  const gid = group.id;
  const isLocked = group.props.locked === true;
  const isVisible = group.props.visible !== false;
  const isSelected = propsIsSelected !== undefined ? propsIsSelected : (selectedIds ? selectedIds.includes(gid) : false);

  const toggleLock = (e: React.MouseEvent) => {
    e.stopPropagation();
    // The group alone. Membership carries the lock now — `isLockedInTree`
    // resolves it through the ancestors — so a member that joins later is
    // covered, a grandchild is covered, and a member the user locked by hand
    // survives the group being unlocked.
    useHistoryStore.getState().executeCommand(new UpdatePropertyCommand(
      gid,
      { locked: group.props.locked },
      { locked: !isLocked },
      DISCRETE_EDIT,
    ));
  };

  const toggleVisibility = (e: React.MouseEvent) => {
    e.stopPropagation();
    // Only the group: hiding a container hides everything Konva draws inside
    // it, and touching the members would lose whichever of them were already
    // hidden individually.
    useHistoryStore.getState().executeCommand(
      new UpdatePropertyCommand(gid, { visible: group.props.visible }, { visible: !isVisible }, DISCRETE_EDIT),
    );
  };

  return (
    <div
      className={cn(
        "flex items-center justify-between p-2 rounded-md cursor-pointer transition-colors group/header border border-transparent",
        isDragging ? DRAGGED_ROW : "hover:bg-accent",
        isSelected && !isDragging && "bg-accent"
      )}
      onClick={(e) => {
        if (onClick) {
          onClick(e);
        } else {
          e.stopPropagation();
          selectGroup(gid);
        }
      }}
      onContextMenu={onContextMenu}
    >
      <div className="flex items-center gap-1.5 flex-1 min-w-0">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleCollapse();
          }}
          className="p-0.5 hover:bg-accent rounded shrink-0"
        >
          {isCollapsed ? (
            <ChevronRight className="w-3.5 h-3.5 text-muted-foreground" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" />
          )}
        </button>
        <SquareDashed className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
        <GroupNameInput group={group} />
      </div>
      <div className="flex items-center gap-3 shrink-0 opacity-0 group-hover/header:opacity-100 transition-opacity">
        <Button
          variant="ghost"
          size="icon"
          className={cn(
            "h-5 w-5 hover:bg-primary/10",
            !isVisible ? "opacity-100" : "opacity-60 hover:opacity-100"
          )}
          onClick={toggleVisibility}
          title={isVisible ? "Hide Group" : "Show Group"}
        >
          {isVisible ? (
            <Eye className="w-3.5 h-3.5" />
          ) : (
            <EyeOff className="w-3.5 h-3.5" />
          )}
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className={cn(
            "h-5 w-5 hover:bg-primary/10",
            isLocked ? "opacity-100" : "opacity-60 hover:opacity-100"
          )}
          onClick={toggleLock}
          title={isLocked ? "Unlock Group" : "Lock Group"}
        >
          {isLocked ? (
            <Lock className="w-3.5 h-3.5" />
          ) : (
            <Unlock className="w-3.5 h-3.5" />
          )}
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="h-5 w-5 hover:bg-primary/10 text-destructive hover:text-destructive opacity-60 hover:opacity-100"
          onClick={(e) => {
            e.stopPropagation();
            ungroupObjects([gid]);
          }}
          title="Ungroup"
        >
          <UnfoldVertical className="w-3.5 h-3.5" />
        </Button>
      </div>
    </div>
  );
}

/**
 * A group row renames through the same field every other row does.
 *
 * It used to keep a private `<input>` and its own `isEditing` flag, which meant
 * three things at once. F2 and the context menu's Rename both set `renamingId`
 * and nothing in the tree was watching it, so both did nothing at all on a
 * group — the menu item was drawn enabled and the keystroke was swallowed. And
 * Escape in that box did not stop propagating, so abandoning a group rename
 * also cleared the canvas selection: `RenameField` had already been given the
 * fix and the reasoning for exactly that, and its sibling never got either.
 */
function GroupNameInput({ group }: { group: SceneObject }) {
  return (
    <RenameField
      id={group.id}
      value={sceneRowLabel(group)}
      // The label falls back to the word "Group", and opening the box on that
      // word would make the user clear something they never typed.
      editValue={group.props.name ?? ''}
      placeholder="Group"
      onCommit={(name) => {
        if (!name) return;
        useHistoryStore.getState().executeCommand(
          new UpdatePropertyCommand(group.id, { name: group.props.name }, { name }, DISCRETE_EDIT),
        );
      }}
      textClassName="text-sm leading-5 font-medium px-1 py-0.5 border-b border-transparent"
      inputClassName="text-sm leading-5 font-medium px-1 py-0.5"
    />
  );
}

function ObjectNameInput({ obj }: { obj: SceneObject }) {
  return (
    <RenameField
      id={obj.id}
      // The same rule the tree's own labels and its filter use, rather than a
      // third copy of it.
      value={sceneRowLabel(obj)}
      onCommit={(name) => {
        // An emptied field keeps the object's name: unlike an animation, an
        // object has no type label to fall back to, only its raw id.
        if (!name) return;
        useHistoryStore.getState().executeCommand(
          new UpdatePropertyCommand(obj.id, { name: obj.props.name }, { name }, DISCRETE_EDIT)
        );
      }}
      textClassName="text-sm leading-5 px-1 py-0.5 border-b border-transparent"
      inputClassName="text-sm leading-5 px-1 py-0.5"
    />
  );
}

import { useEditContextProps } from '@/hooks/useEditContext';
import { openContextMenu } from '../shell/ContextMenu';

/** A row as the list draws it, with the nesting flattened to a depth. */
interface FlatRow {
  obj: SceneObject;
  depth: number;
  isGroup: boolean;
  collapsed: boolean;
}

/**
 * The tree as one list, in display order.
 *
 * Sorting works on a flat list of ids, so the nesting is carried as a number
 * rather than as nested containers. Children are reversed at every level for
 * the same reason the roots are: the scene stores paint order and the panel
 * lists what is in front first.
 */
function flattenRows(
  nodes: readonly SceneTreeNode[],
  collapsedGroups: Record<string, boolean>,
  searching: boolean,
  depth = 0,
): FlatRow[] {
  return nodes.flatMap(node => {
    const isGroup = node.obj.type === 'group';
    // A collapsed group is expanded for the duration of a search: the rows left
    // in the tree are there because they matched, so hiding them again would
    // leave the panel looking empty.
    const collapsed = isGroup && !searching && (collapsedGroups[node.obj.id] || false);
    const row: FlatRow = { obj: node.obj, depth, isGroup, collapsed };
    if (!isGroup || collapsed) return [row];
    return [
      row,
      ...flattenRows([...node.children].reverse(), collapsedGroups, searching, depth + 1),
    ];
  });
}

/**
 * A press that lands on a control belongs to that control, not to a drag.
 *
 * The row is its own drag handle, so the eye, lock and delete buttons and the
 * rename field all sit inside the thing being dragged; without this the pointer
 * would carry the row off instead of pressing them.
 */
class RowPointerSensor extends PointerSensor {
  static activators = [{
    eventName: 'onPointerDown' as const,
    handler: ({ nativeEvent }: React.PointerEvent) => {
      const target = nativeEvent.target as HTMLElement | null;
      return !target?.closest('button, input');
    },
  }];
}

/**
 * The wrapper that carries a row: its indent, and its place in the sort.
 *
 * The drag attributes are deliberately left off. They would make every row
 * focusable and announce it as draggable by keyboard, and it is not: Space is
 * the transport's, claimed globally before a keyboard sensor could see it.
 */
function SortableRow({ id, depth, disabled, children }: {
  id: string;
  /** Mid-drag this is where the row would land, so the indent is the preview. */
  depth: number;
  disabled: boolean;
  children: React.ReactNode;
}) {
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id, disabled });

  return (
    <div
      ref={setNodeRef}
      style={{
        paddingLeft: depth * INDENT_STEP,
        transform: CSS.Translate.toString(transform),
        transition,
        // The row being carried is drawn by the overlay instead, which is not
        // inside this panel and so is not clipped by it. It keeps its slot and
        // its transform, invisibly: that is what opens the gap at the position
        // the drop would land in.
        opacity: isDragging ? 0 : undefined,
        // Wanted by the pointer sensor, and set here rather than as a class so
        // the row's own styling is left exactly as it was.
        touchAction: 'none',
      }}
      {...listeners}
    >
      {children}
    </div>
  );
}

export function SceneActions() {
  const objects = useRuntimeStore((s) => s.objects);
  const groupObjects = useRuntimeStore((s) => s.groupObjects);
  const selectedIds = useEditorStore((s) => s.selectedIds);
  const canGroup = selectedIds.length >= 2;

  return (
    <>
      <PanelBadge>{objects.length}</PanelBadge>
      <Button
        variant="ghost"
        size="icon"
        className={cn(
          "h-[22px] w-[22px] rounded-[4px] text-foreground/60 hover:bg-foreground/[0.07] hover:text-foreground/90 dark:text-foreground/60 dark:hover:text-foreground/90",
          !canGroup && "opacity-30"
        )}
        disabled={!canGroup}
        onClick={() => groupObjects(selectedIds)}
        title={canGroup ? 'Group selected' : 'Select two or more objects to group'}
      >
        <FolderPlus className="h-3.5 w-3.5" />
      </Button>
    </>
  );
}

export function ObjectList() {
  // Per field: the list only redraws for the object set itself, not for every
  // property write that happens to land in the same store.
  const objects = useRuntimeStore(s => s.objects);
  const ungroupObjects = useRuntimeStore(s => s.ungroupObjects);
  const selectedIds = useEditorStore(s => s.selectedIds);
  const selectObject = useEditorStore(s => s.selectObject);
  const selectGroup = useEditorStore(s => s.selectGroup);
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  
  const sceneFocus = useEditContextProps('scene');
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [query, setQuery] = useState('');
  const search = query.trim().toLowerCase();

  const handleObjectContextMenu = (e: React.MouseEvent, objId: string) => {
    if (!selectedSet.has(objId)) {
      selectObject(objId, false);
    }
    openContextMenu(e, 'scene');
  };

  const handleGroupContextMenu = (e: React.MouseEvent, gid: string) => {
    selectGroup(gid);
    openContextMenu(e, 'scene');
  };

  const handlePanelContextMenu = (e: React.MouseEvent) => {
    // If context menu event was handled by a child (e.g. object/group header), ignore
    if (e.defaultPrevented) return;
    openContextMenu(e, 'scene');
  };

  const [draggingId, setDraggingId] = useState<string | null>(null);
  // Only the level, not the raw offset: the list redraws when the drag
  // crosses into another level and stays still in between.
  const [dragDepth, setDragDepth] = useState<number | null>(null);
  // Suppresses the deselect-on-empty-space click that fires right after a drag
  const justDraggedRef = useRef(false);

  // The same 5px the panel asked for before a press counted as a drag, so a
  // click on a row still selects it rather than nudging it a pixel.
  const sensors = useSensors(useSensor(RowPointerSensor, {
    activationConstraint: { distance: 5 },
  }));

  const getObjectIcon = (type: string) => {
    switch (type) {
      case 'shape':
        return <Shapes className="mr-2 h-4 w-4" />;
      case 'box':
        return <Square className="mr-2 h-4 w-4" />;
      case 'circle':
        return <Circle className="mr-2 h-4 w-4" />;
      case 'text':
        return <Type className="mr-2 h-4 w-4" />;
      case 'image':
        return <ImageIcon className="mr-2 h-4 w-4" />;
      case 'svg':
        return <FileImage className="mr-2 h-4 w-4" />;
      case 'video':
        return <VideoIcon className="mr-2 h-4 w-4" />;
      case 'audio':
        return <Volume2 className="mr-2 h-4 w-4" />;
      default:
        return '?';
    }
  };

  const toggleVisibility = (obj: SceneObject) => {
    const cmd = new UpdatePropertyCommand(
      obj.id, 
      { visible: obj.props.visible }, 
      { visible: obj.props.visible === false ? true : false },
      DISCRETE_EDIT,
    );
    useHistoryStore.getState().executeCommand(cmd);
  };

  const toggleLock = (obj: SceneObject) => {
    const cmd = new UpdatePropertyCommand(
      obj.id, 
      { locked: obj.props.locked }, 
      { locked: !obj.props.locked },
      DISCRETE_EDIT,
    );
    useHistoryStore.getState().executeCommand(cmd);
  };

  // The scene is a forest of real group objects, so the rows follow the tree
  // rather than being reconstructed from a shared tag. Reversed because the
  // panel lists the topmost object first while the scene stores paint order.
  const rootNodes = useMemo(() => [...buildSceneTree(objects)].reverse(), [objects]);
  const visibleNodes = search ? filterSceneTree(rootNodes, search) : rootNodes;
  const flatRows = flattenRows(visibleNodes, collapsedGroups, search.length > 0);

  const handleDragStart = ({ active }: DragStartEvent) => {
    const id = String(active.id);
    setDraggingId(id);
    // Published for the drop targets in other panels: they sit outside this
    // context, so dnd-kit cannot tell them anything. Groups are not offered,
    // because nothing outside this panel accepts one.
    const row = flatRows.find(entry => entry.obj.id === id);
    useEditorStore.getState().setSceneDragObjectId(row && !row.isGroup ? id : null);
  };

  const dropRows = (): DropRow[] =>
    flatRows.map(row => ({ id: row.obj.id, depth: row.depth, isGroup: row.isGroup }));

  const handleDragMove = ({ active, over, delta }: DragMoveEvent) => {
    const projected = over && projectDrop(dropRows(), String(active.id), String(over.id), delta.x);
    setDragDepth(projected ? projected.depth : null);
  };

  const endDrag = () => {
    setDraggingId(null);
    setDragDepth(null);
    useEditorStore.getState().setSceneDragObjectId(null);
    justDraggedRef.current = true;
    setTimeout(() => { justDraggedRef.current = false; }, 0);
  };

  const handleDragEnd = ({ active, over, delta }: DragEndEvent) => {
    const rows = dropRows();
    endDrag();
    // Nothing underneath means it was let go outside the list — over the shape
    // picker in the property panel, say, which takes the drop itself.
    if (!over) return;

    const projected = projectDrop(rows, String(active.id), String(over.id), delta.x);
    if (!projected) return;

    const result = resolveSceneDrop(objects, String(active.id), {
      overId: String(over.id),
      parentId: projected.parentId,
    }, rows);
    if (!result) return;

    const commands: Command[] = [];
    if (result.reparents.length > 0) {
      commands.push(new UpdateMultiplePropertiesCommand(result.reparents, DISCRETE_EDIT));
    }
    // Reparent first, then reorder: the order was worked out with the new
    // parent already applied, and undo runs them back the other way.
    const previous = objects.map(obj => obj.id);
    if (result.order.some((id, index) => previous[index] !== id)) {
      commands.push(new ReorderObjectsCommand(previous, result.order));
    }

    // Dragging the last member out empties the group it came from, and an empty
    // group is unreachable: it draws nothing, so it has no hit region, while
    // keeping its row, its track and its animations. Appended last so undo —
    // which replays in reverse — puts it back before the member names it again.
    const moved = new Map(result.reparents.map(
      update => [update.objectId, update.newProps.groupId],
    ));
    for (const id of emptiedGroupIds(objects, { moved })) {
      commands.push(new DeleteObjectCommand(id));
    }

    if (commands.length === 1) {
      useHistoryStore.getState().executeCommand(commands[0]);
    } else if (commands.length > 1) {
      useHistoryStore.getState().executeCommand(new BatchCommand('Reorder scene', commands));
    }
  };

  const lastSelectedRowIdRef = useRef<string | null>(null);

  const handleRowClick = (e: React.MouseEvent, id: string, isGroup: boolean) => {
    e.stopPropagation();
    const { selectedIds, selectObject, selectGroup, selectMany } = useEditorStore.getState();

    if (e.shiftKey) {
      const anchorId = lastSelectedRowIdRef.current ?? (selectedIds.length > 0 ? selectedIds[selectedIds.length - 1] : id);
      const rowIds = flatRows.map(r => r.obj.id);
      const fromIdx = rowIds.indexOf(anchorId);
      const toIdx = rowIds.indexOf(id);
      if (fromIdx !== -1 && toIdx !== -1) {
        const min = Math.min(fromIdx, toIdx);
        const max = Math.max(fromIdx, toIdx);
        const range = rowIds.slice(min, max + 1);
        selectMany(range, false);
        return;
      }
    }

    if (e.ctrlKey || e.metaKey) {
      if (isGroup) {
        if (selectedIds.includes(id)) {
          useEditorStore.setState({ selectedIds: selectedIds.filter(sid => sid !== id) });
        } else {
          selectGroup(id);
        }
      } else {
        selectObject(id, true);
      }
      lastSelectedRowIdRef.current = id;
      return;
    }

    if (isGroup) {
      selectGroup(id);
    } else {
      selectObject(id, false);
    }
    lastSelectedRowIdRef.current = id;
  };

  const renderObjectRow = (obj: SceneObject, isDragging = false) => (
    <div
      className={cn(
        'flex items-center gap-2 rounded-md p-2 transition-colors border border-transparent',
        draggingId ? 'cursor-grabbing' : 'cursor-pointer hover:bg-accent',
        selectedSet.has(obj.id) && !isDragging && 'bg-accent',
        isDragging && DRAGGED_ROW,
      )}
      onClick={(e) => handleRowClick(e, obj.id, false)}
      onContextMenu={(e) => handleObjectContextMenu(e, obj.id)}
    >
      <span className="text-lg">{getObjectIcon(obj.type)}</span>
      <ObjectNameInput obj={obj} />

      <Button
        variant="ghost"
        size="icon"
        className="h-6 w-6"
        onClick={(e) => { e.stopPropagation(); toggleVisibility(obj); }}
      >
        {obj.props.visible !== false
          ? <Eye className="h-2 w-2 opacity-50" />
          : <EyeOff className="h-2 w-2 opacity-50" />}
      </Button>

      <Button
        variant="ghost"
        size="icon"
        className="h-6 w-6"
        onClick={(e) => { e.stopPropagation(); toggleLock(obj); }}
      >
        {obj.props.locked
          ? <Lock className="h-2 w-2 opacity-50" />
          : <Unlock className="h-2 w-2 opacity-50" />}
      </Button>

      <Button
        variant="ghost"
        size="icon"
        className="h-6 w-6 text-destructive hover:text-destructive"
        onClick={(e) => {
          e.stopPropagation();
          useEditorStore.getState().deleteObjects([obj.id]);
        }}
      >
        <Trash2 className="h-2 w-2 opacity-50" />
      </Button>
    </div>
  );

  const renderRow = (row: FlatRow, isDragging = false): React.ReactNode => {
    if (!row.isGroup) return renderObjectRow(row.obj, isDragging);

    const gid = row.obj.id;
    return (
      <GroupHeader
        group={row.obj}
        isSelected={selectedSet.has(gid)}
        selectGroup={selectGroup}
        ungroupObjects={ungroupObjects}
        isCollapsed={row.collapsed}
        onToggleCollapse={() => setCollapsedGroups(prev => ({ ...prev, [gid]: !prev[gid] }))}
        onContextMenu={(e) => handleGroupContextMenu(e, gid)}
        onClick={(e) => handleRowClick(e, gid, true)}
        isDragging={isDragging}
      />
    );
  };

  /**
   * The row being carried, drawn outside the panel.
   *
   * The panel scrolls, so its contents are clipped to it: a row moved by its own
   * transform disappeared at the edge, which made dropping one onto a target in
   * another panel — the object-path picker — a gesture with no visible subject
   * halfway through. An overlay is positioned against the viewport instead, and
   * portalled out of the panel so no ancestor's clipping or containing block
   * applies.
   *
   * Out of the panel, but not out of the application: the theme is a class on
   * the editor's own root rather than on the document, so a portal to the body
   * would resolve the light palette and the carried row came out white on a dark
   * theme. The root is still an ancestor of this panel, so mounting there clears
   * the clipping without leaving the scope that defines the colours. Resolved
   * after mount, because on the first render the root is not in the document
   * yet — nothing can be dragged by then either.
   *
   * It carries the depth the drop is projected to land at, because that indent
   * is the only preview of how far a horizontal drag would nest the row, and the
   * copy in the list is invisible while this is up.
   */
  const [overlayHost, setOverlayHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setOverlayHost(document.querySelector<HTMLElement>('[data-theme]') ?? document.body);
  }, []);

  const draggingRow = draggingId ? flatRows.find(row => row.obj.id === draggingId) : undefined;

  const dragOverlay = overlayHost && createPortal(
    // Transparent to the pointer. dnd-kit positions the overlay under the cursor
    // and gives it no pointer-events rule of its own, so it sat between the
    // cursor and whatever was being dragged onto — and the object-path picker,
    // which adopts a shape on its own pointer enter and release, stopped seeing
    // either.
    <DragOverlay style={{ pointerEvents: 'none' }}>
      {draggingRow && (
        <div style={{ paddingLeft: (dragDepth ?? draggingRow.depth) * INDENT_STEP }}>
          {renderRow(draggingRow, true)}
        </div>
      )}
    </DragOverlay>,
    overlayHost,
  );

  return (
    <Panel className="h-full" onContextMenu={handlePanelContextMenu} {...sceneFocus}>
      <PanelContent className="flex flex-col p-0">
        {/* The panel's own right-click menu acts on the selection — Delete
            included — so it stays off the search field, where a right-click
            means the field's own editing menu. */}
        <div className="shrink-0 border-b border-border/60 p-2" onContextMenu={(e) => e.stopPropagation()}>
          <SearchInput
            value={query}
            onChange={setQuery}
            placeholder="Search objects..."
            aria-label="Filter scene objects"
            inputClassName="h-7"
          />
        </div>
        <ScrollArea
          fitWidth
          className="min-h-0 flex-1"
          onClick={() => {
            if (justDraggedRef.current) return;
            // The mode too. Clearing the selection alone left a shape open for
            // point editing with nothing selected to show it: the canvas kept
            // the "Click: Add point" overlay and suppressed the transform
            // handles, and Delete went on removing points from a shape the user
            // could see no selection on.
            leaveScene();
          }}
        >
          <div className="space-y-1 p-2">
            {flatRows.length === 0 ? (
              <div className="flex h-32 items-center justify-center">
                <p className="text-sm text-muted-foreground">
                  {rootNodes.length === 0 ? 'No objects' : 'No matching objects'}
                </p>
              </div>
            ) : (
              <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragStart={handleDragStart}
                onDragMove={handleDragMove}
                onDragEnd={handleDragEnd}
                onDragCancel={endDrag}
              >
                <SortableContext
                  items={flatRows.map(row => row.obj.id)}
                  strategy={verticalListSortingStrategy}
                >
                  {flatRows.map(row => (
                    <SortableRow
                      key={row.obj.id}
                      id={row.obj.id}
                      depth={draggingId === row.obj.id && dragDepth !== null
                        ? dragDepth
                        : row.depth}
                      // A filtered list is a subset with its groups forced open;
                      // a drop index into it does not mean anything against the
                      // scene behind it.
                      disabled={search.length > 0}
                    >
                      {renderRow(row)}
                    </SortableRow>
                  ))}
                </SortableContext>
                {dragOverlay}
              </DndContext>
            )}
          </div>
        </ScrollArea>
      </PanelContent>

    </Panel>
  );
}
