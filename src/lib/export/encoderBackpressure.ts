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
 * How deep the encoder's queue may get before the frame loop stops feeding it.
 *
 * A pair, deliberately: the loop waits once the queue passes the high mark and
 * resumes only when it has fallen below the low one. Collapsing them to a
 * single number makes the loop wait again on the very next frame, which turns
 * one pause into a stutter for the rest of the export; inverting them removes
 * the backpressure altogether and the queue grows until the encoder runs the
 * machine out of memory.
 */
export const ENCODE_QUEUE_HIGH_WATER = 30;
export const ENCODE_QUEUE_LOW_WATER = 10;

/**
 * How long a queue may fail to drain before the export is called stalled.
 *
 * Long enough that a slow machine encoding 4K is never mistaken for a broken
 * one, short enough that a genuinely wedged encoder does not hold the
 * application open indefinitely.
 */
export const ENCODE_STALL_TIMEOUT_MS = 30_000;

/**
 * How often the waiting loop asks again.
 *
 * Short enough that the pause costs the export nothing measurable, long enough
 * that it is not a spin.
 */
export const ENCODE_POLL_INTERVAL_MS = 10;

/** Whether the frame loop must pause before submitting the next frame. */
export function shouldWaitForEncoder(queueSize: number): boolean {
    return queueSize > ENCODE_QUEUE_HIGH_WATER;
}

/** Everything the decision below is made from. */
export interface EncoderWaitState {
    readonly queueSize: number;
    /** `VideoEncoder.state`, which goes to `closed` on a fatal error. */
    readonly encoderState: 'unconfigured' | 'configured' | 'closed';
    readonly cancelRequested: boolean;
    /** Whether the encoder has reported an error through its callback. */
    readonly encoderFailed: boolean;
    /** Since the wait began, from a clock that does not go backwards. */
    readonly elapsedMs: number;
}

export type EncoderWaitVerdict =
    | 'wait'
    | 'proceed'
    | 'cancelled'
    | 'encoder-failed'
    | 'encoder-closed'
    | 'stalled';

/**
 * What the frame loop should do while the encoder catches up.
 *
 * The order is the whole of it, and each step earns its place:
 *
 *   1. **Cancelled** first, so a user who pressed Cancel is never told the
 *      encoder stalled — which is what happens if the deadline is consulted
 *      first and the wait had already been long.
 *   2. **Failed** before drained. A `VideoEncoder` reports failure through a
 *      callback rather than by throwing, and a queue that empties *because the
 *      encoder died* looks exactly like one that emptied because it kept up.
 *      Reading the queue first meant the loop went on submitting frames to a
 *      dead encoder and finalised a truncated file that reported success.
 *   3. **Closed** before drained, for the same reason with a different
 *      symptom: a closed encoder's queue never moves, so leaving this out
 *      turns an error that is already known into a thirty-second hang.
 *   4. **Drained** before the deadline, so a queue that came good on the same
 *      tick the deadline passed is not failed for it. The deadline is a
 *      backstop, not a race.
 */
export function encoderWaitVerdict(state: EncoderWaitState): EncoderWaitVerdict {
    if (state.cancelRequested) return 'cancelled';
    if (state.encoderFailed) return 'encoder-failed';
    if (state.encoderState !== 'configured') return 'encoder-closed';
    if (state.queueSize < ENCODE_QUEUE_LOW_WATER) return 'proceed';
    if (state.elapsedMs > ENCODE_STALL_TIMEOUT_MS) return 'stalled';

    return 'wait';
}

export interface WaitForEncoderOptions {
    readonly encoder: VideoEncoder;
    readonly isCancelled: () => boolean;
    readonly getError: () => Error | null;
    readonly createCancelError?: () => Error;
}

/**
 * Waits for the encoder queue to drain below `ENCODE_QUEUE_LOW_WATER` reactively
 * using the `dequeue` event, avoiding unnecessary CPU polling while enforcing
 * stall timeouts.
 */
export function waitForEncoderDrain(options: WaitForEncoderOptions): Promise<void> {
    const { encoder, isCancelled, getError, createCancelError } = options;
    if (!shouldWaitForEncoder(encoder.encodeQueueSize)) {
        return Promise.resolve();
    }

    return new Promise<void>((resolve, reject) => {
        const startedWaiting = performance.now();
        let timerId: ReturnType<typeof setTimeout> | null = null;

        const cleanup = () => {
            if (typeof encoder.removeEventListener === 'function') {
                encoder.removeEventListener('dequeue', onDequeue);
            }
            if (timerId !== null) {
                clearTimeout(timerId);
                timerId = null;
            }
        };

        const check = () => {
            const encoderError = getError();
            const verdict = encoderWaitVerdict({
                queueSize: encoder.encodeQueueSize,
                encoderState: encoder.state,
                cancelRequested: isCancelled(),
                encoderFailed: encoderError !== null,
                elapsedMs: performance.now() - startedWaiting,
            });

            switch (verdict) {
                case 'proceed':
                    cleanup();
                    return resolve();
                case 'cancelled':
                    cleanup();
                    return reject(createCancelError ? createCancelError() : new Error('Export cancelled'));
                case 'encoder-failed':
                    cleanup();
                    return reject(encoderError ?? new Error('Encoder failed'));
                case 'encoder-closed':
                    cleanup();
                    return reject(new Error('Encoder closed before the export finished'));
                case 'stalled':
                    cleanup();
                    return reject(new Error(
                        `Encoder stalled: encode queue did not drain within ${ENCODE_STALL_TIMEOUT_MS / 1000}s`
                    ));
                case 'wait': {
                    const elapsed = performance.now() - startedWaiting;
                    const remainingMs = Math.max(0, ENCODE_STALL_TIMEOUT_MS - elapsed + 10);
                    const nextCheckMs = Math.min(250, remainingMs);
                    timerId = setTimeout(check, nextCheckMs);
                    break;
                }
            }
        };

        const onDequeue = () => {
            if (timerId !== null) {
                clearTimeout(timerId);
                timerId = null;
            }
            check();
        };

        if (typeof encoder.addEventListener === 'function') {
            encoder.addEventListener('dequeue', onDequeue);
        }
        check();
    });
}
