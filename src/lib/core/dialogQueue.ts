/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */

/**
 * One dialog at a time, in the order they were raised.
 *
 * There is a single dialog window and there was a single slot holding what it
 * had yet to collect, so a second message raised while the first was still
 * outstanding simply overwrote it. When the first was a *question* — the
 * unsaved-changes prompt, say — that destroyed the only reference to its reply
 * channel: the prompt's promise never settled, the guard that stops a second
 * close prompt stayed set, and the editor could not be closed again for the
 * rest of the session. An autosave failure arriving at the wrong moment was
 * enough.
 *
 * Serialising is what fixes it rather than keying the slot per request: the
 * dialog window asks blind, with no identifier to key on, and the loss also
 * happens inside that window after delivery. Not sending the second message
 * until the first has settled is the only thing that prevents both.
 *
 * Deliberately free of Tauri imports — the queueing rule is the part worth
 * testing, and the environment the tests run in has no window at all.
 */

/** What a dialog came back with, or null for dismissed, failed or never shown. */
export type DialogAnswer = string | null;

/**
 * Shows one entry and calls `done` exactly once when it is finished with.
 *
 * A presenter that throws is treated as a dialog that never appeared, which is
 * the same outcome for the caller as one that was dismissed.
 */
export type DialogPresenter<TPayload> = (
    payload: TPayload,
    done: (answer: DialogAnswer) => void,
) => void | Promise<void>;

export interface DialogQueue<TPayload> {
    /** Queues a payload and resolves when its dialog settles. Never rejects. */
    enqueue(payload: TPayload): Promise<DialogAnswer>;
    /** Settles everything outstanding as dismissed. For a window going away. */
    cancelOutstanding(): void;
    /** How many entries are waiting, including the one on screen. */
    pending(): number;
}

interface Entry<TPayload> {
    payload: TPayload;
    settle: (answer: DialogAnswer) => void;
    /** Entries that collapsed into this one and settle with the same answer. */
    joined: ((answer: DialogAnswer) => void)[];
}

/**
 * Whether a second payload says the same thing as one already waiting.
 *
 * Only for entries with nothing to answer. Two identical notices are one
 * notice; two identical questions are two questions, because each has a caller
 * waiting on its own reply and collapsing them would answer one of them with
 * the other's button.
 */
export type DialogSameness<TPayload> = (a: TPayload, b: TPayload) => boolean;

export function createDialogQueue<TPayload>(
    present: DialogPresenter<TPayload>,
    isDuplicateNotice: DialogSameness<TPayload> = () => false,
): DialogQueue<TPayload> {
    const waiting: Entry<TPayload>[] = [];
    let showing: Entry<TPayload> | null = null;

    const advance = (): void => {
        if (showing) return;
        const next = waiting.shift();
        if (!next) return;
        showing = next;

        let done = false;
        const finish = (answer: DialogAnswer): void => {
            // A presenter is free to report twice — a reply arriving just as the
            // window is destroyed does exactly that — and the second must not
            // settle the entry after it.
            if (done) return;
            done = true;
            showing = null;
            next.settle(answer);
            for (const joined of next.joined) joined(answer);
            advance();
        };

        try {
            const shown = present(next.payload, finish);
            // A rejected presenter is a dialog that never appeared. Without
            // this the queue would stall on it and every later dialog with it.
            if (shown instanceof Promise) shown.catch(() => finish(null));
        } catch {
            finish(null);
        }
    };

    return {
        enqueue(payload: TPayload): Promise<DialogAnswer> {
            return new Promise<DialogAnswer>((resolve) => {
                const twin = waiting.find(entry => isDuplicateNotice(entry.payload, payload));
                if (twin) {
                    twin.joined.push(resolve);
                    return;
                }
                waiting.push({ payload, settle: resolve, joined: [] });
                advance();
            });
        },

        cancelOutstanding(): void {
            // Drained before settling: a settle can enqueue again, and the
            // replacement must not be thrown away by this same call.
            const abandoned = waiting.splice(0, waiting.length);
            const onScreen = showing;
            showing = null;
            for (const entry of abandoned) {
                entry.settle(null);
                for (const joined of entry.joined) joined(null);
            }
            if (onScreen) {
                onScreen.settle(null);
                for (const joined of onScreen.joined) joined(null);
            }
        },

        pending(): number {
            return waiting.length + (showing ? 1 : 0);
        },
    };
}

/**
 * Whether two deliveries describe the same dialog.
 *
 * A question carries a reply channel that is unique to it, so that alone
 * settles it. A notice has none, and two notices reading the same thing are
 * indistinguishable — which is the right answer, because the only use of this
 * is deciding whether an arriving payload *replaces* the one on screen, and a
 * notice replacing an identical notice replaces nothing.
 */
export function isSameDialog(
    current: { message: string; replyTo?: { event: string } } | null | undefined,
    incoming: { message: string; replyTo?: { event: string } },
): boolean {
    if (!current) return false;
    if (current.replyTo || incoming.replyTo) {
        return current.replyTo?.event === incoming.replyTo?.event;
    }
    return current.message === incoming.message;
}
