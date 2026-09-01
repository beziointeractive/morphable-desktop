/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useMemo, useState } from 'react';
import type { SceneObject } from '@/engine/Types';
import { Button } from '@/components/ui/button';
import { ChevronDown, Search, Shapes } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/core/utils';
import { useEditorStore } from '@/stores/editorStore';
import { useRuntimeStore } from '@/stores/runtimeStore';

/**
 * Picks the shape object whose outline a move animation follows.
 *
 * A popover rather than a `Select`, because this control has to do two things
 * Radix's select cannot: host a filter box (its typeahead swallows the
 * keystrokes) and accept a drop. It follows `EasingControl`, which is the
 * app's existing answer to "looks like a select, is really a list".
 */

/** What the Scene panel calls an object, so the two lists agree. */
function objectLabel(obj: SceneObject): string {
    return obj.props.name || obj.id;
}

export interface ShapeObjectPickerProps {
    /** Id of the chosen shape, or null when nothing is picked yet. */
    value: string | null;
    onChange: (shapeId: string) => void;
    /** Left out of the list: an object cannot be its own motion guide. */
    excludeId?: string;
    triggerClassName?: string;
}

export function ShapeObjectPicker({
    value,
    onChange,
    excludeId,
    triggerClassName = 'h-9',
}: ShapeObjectPickerProps) {
    const objects = useRuntimeStore(state => state.objects);
    const sceneDragObjectId = useEditorStore(state => state.sceneDragObjectId);
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const [dropHovered, setDropHovered] = useState(false);

    const shapes = useMemo(
        () => objects.filter(obj => obj.type === 'shape' && obj.id !== excludeId),
        [objects, excludeId],
    );

    const filtered = useMemo(() => {
        const needle = query.trim().toLowerCase();
        if (!needle) return shapes;
        return shapes.filter(shape => objectLabel(shape).toLowerCase().includes(needle));
    }, [shapes, query]);

    // Looked up across every object, not just the offered ones, so a reference
    // to something deleted reads as missing rather than as nothing chosen.
    const selected = value ? objects.find(obj => obj.id === value) : undefined;
    const droppable = shapes.some(shape => shape.id === sceneDragObjectId);

    const adopt = (shapeId: string): void => {
        onChange(shapeId);
        setOpen(false);
        setQuery('');
    };

    const handleDrop = (): void => {
        if (!droppable || !sceneDragObjectId) return;
        setDropHovered(false);
        adopt(sceneDragObjectId);
    };

    return (
        <div className="space-y-1">
            <Popover open={open} onOpenChange={setOpen}>
                <PopoverTrigger asChild>
                    <Button
                        variant="outline"
                        className={cn(
                            'w-full justify-between px-3 text-left border-border hover:bg-accent/50',
                            triggerClassName,
                            droppable && dropHovered && 'border-primary bg-primary/5',
                        )}
                        // Pointer events rather than mouse ones: the scene
                        // panel's drag runs on a pointer sensor that calls
                        // preventDefault on pointerdown, and that suppresses the
                        // compatibility mouse events this used to listen for.
                        onPointerEnter={() => setDropHovered(true)}
                        onPointerLeave={() => setDropHovered(false)}
                        onPointerUp={handleDrop}
                    >
                        <span className="flex items-center gap-2 min-w-0">
                            <Shapes className="w-3.5 h-3.5 shrink-0 opacity-60" />
                            <span className={cn('text-xs truncate', !selected && 'text-muted-foreground')}>
                                {selected
                                    ? objectLabel(selected)
                                    : value ? 'Missing shape' : 'Choose a shape...'}
                            </span>
                        </span>
                        <ChevronDown className="w-3.5 h-3.5 opacity-60 shrink-0" />
                    </Button>
                </PopoverTrigger>
                {/* Sized to the trigger, which the portal cannot do with `w-full`:
                    the content is rendered outside this subtree, against a
                    wrapper that is itself only as wide as what it holds. */}
                <PopoverContent
                    align="start"
                    sideOffset={4}
                    className="w-(--radix-popover-trigger-width) p-2 z-100"
                >
                    <div className="relative">
                        <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3 h-3 opacity-50 pointer-events-none" />
                        <Input
                            autoFocus
                            value={query}
                            onChange={event => setQuery(event.target.value)}
                            placeholder="Filter by name..."
                            className="h-7 pl-6"
                        />
                    </div>
                    <ScrollArea className="max-h-56 mt-2">
                        <div className="space-y-0.5 pr-1">
                            {filtered.length === 0 && (
                                <p className="px-2 py-3 text-xs text-muted-foreground">
                                    {shapes.length === 0 ? 'No shape objects in this scene.' : 'No match.'}
                                </p>
                            )}
                            {filtered.map(shape => (
                                <button
                                    key={shape.id}
                                    type="button"
                                    className={cn(
                                        'flex w-full h-9 items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors cursor-pointer',
                                        shape.id === value ? 'bg-primary/15 text-primary' : 'hover:bg-accent/60',
                                    )}
                                    onClick={() => adopt(shape.id)}
                                >
                                    <Shapes className="w-3.5 h-3.5 shrink-0 opacity-60" />
                                    <span className="truncate">{objectLabel(shape)}</span>
                                </button>
                            ))}
                        </div>
                    </ScrollArea>
                </PopoverContent>
            </Popover>
            {droppable && (
                <p className="text-[10px] text-muted-foreground">Drop the shape here to use its path.</p>
            )}
        </div>
    );
}
