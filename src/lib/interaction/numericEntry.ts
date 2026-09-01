/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { holdToDomain, describeProperty } from '../core/propertyDescriptors';

/**
 * What the text in a number box amounts to, and what to commit for it.
 *
 * Sixty-four places in the editor answered this for themselves, in four
 * different ways, and the commonest of them — `parseFloat(text) || 0` — is
 * wrong in three separate directions at once:
 *
 *   - It commits `0` for a blank box, so a deliberate zero and an empty one are
 *     the same value at the store. Undo cannot tell them apart afterwards.
 *   - It swallows `NaN` into `0`, which is why six sibling sites that forgot the
 *     `|| 0` entirely got away with committing `NaN` — the two spellings look
 *     alike, and `NaN` reaches the file as `null`.
 *   - It lets `Infinity` straight through, because `Infinity` is truthy.
 *     `parseFloat('1e999')` is one keystroke away, and a saved file carries it
 *     as `null` too.
 *
 * THE CONSTRAINT THAT DECIDES THE POLICY. With `<input type="number">` a blank
 * box and a half-typed one are indistinguishable: the HTML value-sanitisation
 * algorithm hands `onChange` an empty string for anything that is not yet a
 * valid number, so `-`, `.`, `1e` and `1-` all arrive exactly as a cleared box
 * does. No rule that reads the text alone can tell "the user cleared this" from
 * "the user is one keystroke into typing −250". That rules out committing
 * anything at all for a blank — which is what made an object jump to x=0 while
 * someone was typing a negative position into it.
 *
 * So: a blank commits nothing and the box keeps the value it had. A field where
 * blank genuinely means "no value" says so explicitly, and has to earn it in a
 * comment — the same bar `propertyDescriptors` sets for a hard range.
 */

/** What a number box's current text amounts to. */
export type NumericEntry =
    | { readonly kind: 'value'; readonly value: number }
    /** Nothing to commit: blank, half-typed, or not a finite number. */
    | { readonly kind: 'pending' }
    /** Cleared, on a field whose blank means "no value". */
    | { readonly kind: 'unset' };

export interface NumericEntryOptions {
    /** Key into the descriptor table, which supplies the scale and hard domain. */
    property?: string;
    /** For a field the table does not describe. Opacity is edited as 0–100. */
    displayScale?: number;
    /** What a cleared box means here. `keep` unless the field earns otherwise. */
    onBlank?: 'keep' | 'unset';
}

const PENDING: NumericEntry = { kind: 'pending' };
const UNSET: NumericEntry = { kind: 'unset' };

/** What this text should commit, if anything. */
export function readNumericEntry(text: string, options: NumericEntryOptions = {}): NumericEntry {
    if (text.trim() === '') {
        return options.onBlank === 'unset' ? UNSET : PENDING;
    }

    // `Number`, not `parseFloat`. `parseFloat` reads as far as it can and stops,
    // so it takes '1e' and '12abc' as 12 and 1 — a leniency a number input
    // hides but the two percent boxes typed as text do not.
    const parsed = Number(text);
    // Non-finite is not a value the document can hold. `Infinity` matters as
    // much as `NaN` here and is the one the old idiom missed: it is truthy, so
    // `|| 0` passed it through to `props` and on to the file.
    if (!Number.isFinite(parsed)) return PENDING;

    const scale = options.displayScale
        ?? (options.property === undefined ? undefined : describeProperty(options.property)?.displayScale)
        ?? 1;
    const stored = parsed / scale;

    return {
        kind: 'value',
        value: options.property === undefined ? stored : holdToDomain(options.property, stored),
    };
}

/**
 * Commits what the text amounts to, and nothing when it amounts to nothing.
 *
 * The shape almost every call site wants: one line, and the three cases it used
 * to get wrong are handled where they can be tested. A field whose blank means
 * "no value" calls `readNumericEntry` and handles `unset` itself, because there
 * is no one right thing to do with it.
 */
export function commitNumber(
    text: string,
    apply: (value: number) => void,
    options: NumericEntryOptions = {},
): void {
    const entry = readNumericEntry(text, options);
    if (entry.kind === 'value') apply(entry.value);
}
