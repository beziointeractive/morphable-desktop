/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useEffect, useMemo, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, BringToFront, Clipboard, Copy, PenLine, SendToBack, Trash2 } from 'lucide-react';
import { useEditorStore, type ContextMenuOwner } from '@/stores/editorStore';
import { useRuntimeStore } from '@/stores/runtimeStore';
import { useTimelineStore } from '@/stores/timelineStore';
import { cn } from '@/lib/core/utils';
import { deleteKeyLabel, shortcutLabel } from '@/lib/interaction/shortcuts';

/**
 * The editor's right-click menus.
 *
 * Shared rather than reimplemented per panel: the scene list and the timeline
 * show the same objects and offer the same actions on them, and two copies of a
 * menu drift — in wording, in shortcuts, and in which action is disabled when
 * nothing is selected. `ContextMenuSurface` carries what every menu needs
 * whatever it acts on: where it sits, when it closes, and who owns it.
 *
 * Only one menu shows at a time, which is what `owner` decides. Every panel that
 * can open one is mounted at once and they all read the same store, so without a
 * discriminator a right-click in the timeline would also open a menu in the
 * scene list.
 */

export interface ContextMenuItemProps {
    label: string;
    shortcut: string;
    icon?: ReactNode;
    onClick: () => void;
    disabled?: boolean;
    destructive?: boolean;
}

export function ContextMenuItem({
    label, shortcut, icon, onClick, disabled, destructive,
}: ContextMenuItemProps) {
    return (
        <button
            type="button"
            onClick={(e) => {
                e.stopPropagation();
                onClick();
            }}
            disabled={disabled}
            className={cn(
                "flex w-full items-center justify-between rounded-sm px-3 py-1.5 text-left text-xs transition-none cursor-pointer border-0 bg-transparent select-none font-light",
                disabled && "opacity-40 cursor-not-allowed pointer-events-none",
                !disabled && !destructive && "text-foreground hover:bg-accent hover:text-accent-foreground",
                !disabled && destructive && "text-destructive hover:bg-destructive/10 hover:text-destructive"
            )}
        >
            <span className="flex items-center space-x-2 shrink-0">
                {icon && <span className="h-3.5 w-3.5 flex items-center justify-center shrink-0">{icon}</span>}
                <span className="whitespace-nowrap">{label}</span>
            </span>
            {shortcut && (
                <span className="ml-6 shrink-0 whitespace-nowrap text-[10px] text-muted-foreground font-mono font-light">
                    {shortcut}
                </span>
            )}
        </button>
    );
}

export function ContextMenuSeparator() {
    return <div className="my-1 h-px bg-border/60" />;
}

/**
 * The keys that reach these actions.
 *
 * One table for both menus, because the router sends a key to whichever surface
 * the user is working in — so Ctrl+C over a timeline clip copies the animation
 * and the same key over the canvas copies the object. Two hand-written copies of
 * these labels would drift, and a menu that names a key it does not have is
 * worse than one that names none.
 */
const EDIT_SHORTCUTS = {
    copy: shortcutLabel('C'),
    paste: shortcutLabel('V'),
    duplicate: shortcutLabel('D'),
    rename: 'F2',
    remove: deleteKeyLabel(),
    // The bracket keys, as every editor that stacks anything spells them.
    bringToFront: shortcutLabel(']', { shift: true }),
    bringForward: shortcutLabel(']'),
    sendBackward: shortcutLabel('['),
    sendToBack: shortcutLabel('[', { shift: true }),
} as const;

/**
 * What the menu occupies, so it can be kept inside the window.
 *
 * The width is the surface's own, not an estimate: the rows are held to one line
 * each, so the widest of them — a restacking label beside a three-part chord —
 * is what the surface has to be able to show.
 */
const MENU_WIDTH = 240;
const MENU_HEIGHT = 380;

/** Opens the menu at a screen position, for the panel that draws it. */
export function showContextMenu(clientX: number, clientY: number, owner: ContextMenuOwner): void {
    useEditorStore.getState().setContextMenu({
        x: Math.max(10, Math.min(clientX, window.innerWidth - MENU_WIDTH - 10)),
        y: Math.max(10, Math.min(clientY, window.innerHeight - MENU_HEIGHT - 10)),
        visible: true,
        owner,
    });
}

/**
 * Opens the menu from a React pointer event.
 *
 * Stops propagation as well as suppressing the browser menu: the dismissal
 * listener below sits on the window, so an event that reached it would close the
 * menu in the same tick it was opened.
 */
export function openContextMenu(e: React.MouseEvent, owner: ContextMenuOwner): void {
    e.preventDefault();
    e.stopPropagation();
    showContextMenu(e.clientX, e.clientY, owner);
}

/** Runs an action and closes the menu, which every item does. */
export function useContextMenuAction(): (action: () => void) => () => void {
    const setContextMenu = useEditorStore(s => s.setContextMenu);
    return (action) => () => {
        action();
        setContextMenu(null);
    };
}

export interface ContextMenuSurfaceProps {
    owner: ContextMenuOwner;
    children: ReactNode;
}

/** The panel a menu's items are drawn on: positioned, dismissible, owned. */
export function ContextMenuSurface({ owner, children }: ContextMenuSurfaceProps) {
    const contextMenu = useEditorStore(s => s.contextMenu);
    const setContextMenu = useEditorStore(s => s.setContextMenu);

    const mine = contextMenu?.visible && contextMenu.owner === owner;

    // Registered by the menu itself rather than by whichever panel happens to
    // host it: the panels live in a dock and can be closed, and a menu whose
    // dismissal depended on some other panel still being mounted would stick.
    useEffect(() => {
        if (!mine) return;
        const close = (e?: Event) => {
            if (e?.type === 'contextmenu') {
                e.preventDefault();
            }
            setContextMenu(null);
        };
        window.addEventListener('click', close);
        window.addEventListener('contextmenu', close);
        window.addEventListener('scroll', close, true);
        return () => {
            window.removeEventListener('click', close);
            window.removeEventListener('contextmenu', close);
            window.removeEventListener('scroll', close, true);
        };
    }, [mine, setContextMenu]);

    if (!mine || !contextMenu) return null;

    return (
        <div
            style={{ top: contextMenu.y, left: contextMenu.x }}
            className="fixed z-50 w-max min-w-[210px] max-w-[320px] rounded-md border border-border bg-popover/95 backdrop-blur-md py-1 px-1 text-popover-foreground shadow-xl animate-in fade-in-50 duration-75 select-none font-light"
            onClick={(e) => e.stopPropagation()}
        >
            {children}
        </div>
    );
}

export interface AnimationContextMenuProps {
    owner: ContextMenuOwner;
    /** The animation that was right-clicked, if any. */
    animationId: string | null;
    /** Where a paste lands. The object the right-clicked animation belongs to. */
    targetObjectId?: string;
}

/**
 * Copy, paste, duplicate and delete, acting on one animation.
 *
 * Shown by the animation list and by the timeline's clips, which are two views
 * of the same thing — so they offer the same actions from the same code, and
 * differ only in which surface owns the open menu.
 */
export function AnimationContextMenu({ owner, animationId, targetObjectId }: AnimationContextMenuProps) {
    const { canPasteAnimation, copyAnimations, pasteAnimations, duplicateAnimation, beginRename } = useEditorStore();
    const removeAnimation = useRuntimeStore(s => s.removeAnimation);
    const selectedItemIds = useTimelineStore(s => s.selectedItemIds);
    const run = useContextMenuAction();

    const targetAnimationIds = useMemo(() => {
        if (!animationId) return [];
        if (selectedItemIds.includes(animationId) && selectedItemIds.length > 1) {
            return selectedItemIds;
        }
        return [animationId];
    }, [animationId, selectedItemIds]);

    return (
        <ContextMenuSurface owner={owner}>
            <ContextMenuItem
                label="Copy"
                shortcut={EDIT_SHORTCUTS.copy}
                icon={<Copy className="h-3.5 w-3.5" />}
                onClick={run(() => { if (targetAnimationIds.length > 0) void copyAnimations(targetAnimationIds); })}
                disabled={targetAnimationIds.length === 0}
            />
            <ContextMenuItem
                label="Paste"
                shortcut={EDIT_SHORTCUTS.paste}
                icon={<Clipboard className="h-3.5 w-3.5" />}
                onClick={run(() => { if (targetObjectId) void pasteAnimations(targetObjectId); })}
                disabled={!canPasteAnimation || !targetObjectId}
            />
            <ContextMenuItem
                label="Duplicate"
                shortcut={EDIT_SHORTCUTS.duplicate}
                icon={<Copy className="h-3.5 w-3.5 opacity-60" />}
                onClick={run(() => { targetAnimationIds.forEach(id => duplicateAnimation(id)); })}
                disabled={targetAnimationIds.length === 0}
            />
            <ContextMenuItem
                label="Rename"
                shortcut={EDIT_SHORTCUTS.rename}
                icon={<PenLine className="h-3.5 w-3.5" />}
                // The field lives on the animation's card, so this brings the
                // card's object into the selection on the way — which is what
                // makes the item work from a timeline clip as well as the list.
                onClick={run(() => { if (animationId) beginRename(animationId); })}
                disabled={!animationId || targetAnimationIds.length > 1}
            />
            <ContextMenuSeparator />
            <ContextMenuItem
                label="Delete"
                shortcut={EDIT_SHORTCUTS.remove}
                icon={<Trash2 className="h-3.5 w-3.5" />}
                onClick={run(() => {
                    targetAnimationIds.forEach(id => removeAnimation(id));
                    useTimelineStore.getState().setSelectedItems([]);
                })}
                disabled={targetAnimationIds.length === 0}
                destructive
            />
        </ContextMenuSurface>
    );
}

export interface ObjectContextMenuProps {
    owner: ContextMenuOwner;
    /** Panel-specific actions, shown between Duplicate and Delete. */
    children?: ReactNode;
}

/** Copy, paste, duplicate and delete, acting on the selected scene objects. */
export function ObjectContextMenu({ owner, children }: ObjectContextMenuProps) {
    const {
        selectedIds, canPaste, canPasteAnimation, beginRename,
        copySelected, pasteSelected, pasteAnimations, duplicateSelected, deleteSelected, reorderSelected,
    } = useEditorStore();
    const run = useContextMenuAction();
    const nothingSelected = selectedIds.length === 0;

    return (
        <ContextMenuSurface owner={owner}>
            <ContextMenuItem
                label="Copy"
                shortcut={EDIT_SHORTCUTS.copy}
                icon={<Copy className="h-3.5 w-3.5" />}
                onClick={run(() => { void copySelected(); })}
                disabled={selectedIds.length === 0}
            />
            <ContextMenuItem
                label="Paste"
                shortcut={EDIT_SHORTCUTS.paste}
                icon={<Clipboard className="h-3.5 w-3.5" />}
                onClick={run(() => { void pasteSelected(); })}
                disabled={!canPaste}
            />
            <ContextMenuItem
                label="Paste Animation"
                shortcut=""
                icon={<Clipboard className="h-3.5 w-3.5 opacity-80" />}
                onClick={run(() => {
                    selectedIds.forEach(id => {
                        void pasteAnimations(id);
                    });
                })}
                disabled={!canPasteAnimation || selectedIds.length === 0}
            />
            <ContextMenuItem
                label="Duplicate"
                shortcut={EDIT_SHORTCUTS.duplicate}
                icon={<Copy className="h-3.5 w-3.5 opacity-60" />}
                onClick={run(duplicateSelected)}
                disabled={selectedIds.length === 0}
            />
            <ContextMenuItem
                label="Rename"
                shortcut={EDIT_SHORTCUTS.rename}
                icon={<PenLine className="h-3.5 w-3.5" />}
                onClick={run(() => beginRename(selectedIds[0]))}
                // One at a time: a name belongs to one object, and there is no
                // sensible answer for what typing one would do to five of them.
                disabled={selectedIds.length !== 1}
            />
            <ContextMenuSeparator />
            <ContextMenuItem
                label="Bring to Front"
                shortcut={EDIT_SHORTCUTS.bringToFront}
                icon={<BringToFront className="h-3.5 w-3.5" />}
                onClick={run(() => reorderSelected('front'))}
                disabled={nothingSelected}
            />
            <ContextMenuItem
                label="Bring Forward"
                shortcut={EDIT_SHORTCUTS.bringForward}
                icon={<ArrowUp className="h-3.5 w-3.5" />}
                onClick={run(() => reorderSelected('forward'))}
                disabled={nothingSelected}
            />
            <ContextMenuItem
                label="Send Backward"
                shortcut={EDIT_SHORTCUTS.sendBackward}
                icon={<ArrowDown className="h-3.5 w-3.5" />}
                onClick={run(() => reorderSelected('backward'))}
                disabled={nothingSelected}
            />
            <ContextMenuItem
                label="Send to Back"
                shortcut={EDIT_SHORTCUTS.sendToBack}
                icon={<SendToBack className="h-3.5 w-3.5" />}
                onClick={run(() => reorderSelected('back'))}
                disabled={nothingSelected}
            />
            {children}
            <ContextMenuSeparator />
            <ContextMenuItem
                label="Delete"
                shortcut={EDIT_SHORTCUTS.remove}
                icon={<Trash2 className="h-3.5 w-3.5" />}
                onClick={run(deleteSelected)}
                disabled={selectedIds.length === 0}
                destructive
            />
        </ContextMenuSurface>
    );
}
