/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { ReactNode } from 'react';

/**
 * One group of controls, under a heading.
 *
 * A flat column of sliders reads as a list of unrelated values — in the narrow
 * animation card most of all, where the labels are the only thing saying what
 * belongs with what. The rule and the heading are the ones both hosts already
 * use for their own sections — the staging form and the animation card — so a
 * group written here does not look like a panel from somewhere else.
 */
export function Section({ title, children }: { title: string; children: ReactNode }) {
    return (
        <div className="space-y-2 pt-2 border-t border-white/5">
            <h4 className="text-xs uppercase text-muted-foreground">{title}</h4>
            {children}
        </div>
    );
}
