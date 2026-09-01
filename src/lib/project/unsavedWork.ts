/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { DialogChoice } from '@/engine/Types';
import { getFileName } from '../core/utils';

/**
 * The question asked before something drops work the user has not saved.
 *
 * One place, because there is more than one way to lose a document and they
 * were not asking the same question: closing the window raised a careful
 * three-answer prompt, and File > Open replaced the document with no prompt at
 * all. Two dialogs written separately drift in wording and, worse, in which
 * answers they offer.
 */

/** What the user asked for that would drop the unsaved work. */
export type DiscardingAction = 'closing' | 'opening';

/** The sentence naming what is about to happen. Only this differs. */
const CONSEQUENCE: Record<DiscardingAction, string> = {
    closing: 'Closing now loses them.',
    opening: 'Opening another project now loses them.',
};

/** Stands in for the file name when the project has never been saved. */
const UNTITLED_NAME = 'This project';

/**
 * Three answers rather than two, because "are you sure?" is the wrong question:
 * the user did mean to do it, and what they need is a way to keep their work
 * while doing it. Dismissing the dialog is read as Cancel — the only reading
 * that cannot lose anything.
 */
export const UNSAVED_WORK_CHOICES: DialogChoice[] = [
    { id: 'cancel', label: 'Cancel' },
    { id: 'discard', label: "Don't Save", tone: 'destructive' },
    { id: 'save', label: 'Save', tone: 'primary' },
];

/**
 * Names the document and says what it is about to lose.
 *
 * Through `getFileName` rather than a split on '/': the close prompt kept only
 * that separator, so a project on Windows was named by its whole path.
 */
export function unsavedWorkMessage(path: string | null, action: DiscardingAction): string {
    const name = path ? getFileName(path) : UNTITLED_NAME;
    return `${name} has changes that have not been saved.\n\n${CONSEQUENCE[action]}`;
}
