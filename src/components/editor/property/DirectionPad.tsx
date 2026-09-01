/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { TEXT_ANIM_DIRECTIONS, type TextAnimDirection } from '@/engine/Types';
import { TEXT_ANIM_DIRECTION_LABELS } from '@/lib/text/textAnimSpec';
import { cn } from '@/lib/core/utils';

/**
 * Typed as a total record so adding a direction to `TEXT_ANIM_DIRECTIONS` fails
 * to compile until it has a glyph, rather than rendering an empty button.
 */
const DIRECTION_ICONS: Record<TextAnimDirection, LucideIcon> = {
    up: ArrowUp,
    down: ArrowDown,
    left: ArrowLeft,
    right: ArrowRight,
};

export interface DirectionPadProps {
    value: TextAnimDirection;
    onChange: (direction: TextAnimDirection) => void;
    label?: string;
}

/**
 * Which way a text animation travels.
 *
 * A row rather than a cross: the value is one of four, the arrow glyphs already
 * carry the spatial meaning, and a 3×3 pad would spend three rows of a card that
 * scrolls past waypoints, colours and easing to say the same thing.
 *
 * Toggle buttons rather than a radio group — a conformant radio group owes the
 * user roving arrow-key focus, which this does not have, where a set of toggle
 * buttons is correct as written and gets Tab traversal for free.
 */
export function DirectionPad({ value, onChange, label = 'Direction' }: DirectionPadProps) {
    return (
        <div className="space-y-1">
            <Label className="text-xs">{label}</Label>
            <div
                role="group"
                aria-label={label}
                className="flex bg-muted/50 p-0.5 rounded-md border border-border/50"
            >
                {TEXT_ANIM_DIRECTIONS.map(direction => {
                    const Icon = DIRECTION_ICONS[direction];
                    const name = TEXT_ANIM_DIRECTION_LABELS[direction];
                    return (
                        <Button
                            key={direction}
                            type="button"
                            variant="ghost"
                            size="sm"
                            // The glyph is the only content, so the accessible name
                            // has to come from here and the selected state from
                            // aria-pressed — a ghost button that merely looks
                            // selected announces nothing at all.
                            aria-pressed={value === direction}
                            aria-label={name}
                            title={name}
                            className={cn(
                                'flex-1 h-7 px-0 rounded-[4px]',
                                value === direction
                                    ? 'bg-background text-foreground shadow-xs'
                                    : 'text-muted-foreground hover:text-foreground',
                            )}
                            onClick={() => onChange(direction)}
                        >
                            <Icon className="w-3.5 h-3.5" />
                        </Button>
                    );
                })}
            </div>
        </div>
    );
}
