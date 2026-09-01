/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { describe, it, expect } from 'vitest';
import {
    ENCODE_QUEUE_HIGH_WATER,
    ENCODE_QUEUE_LOW_WATER,
    ENCODE_STALL_TIMEOUT_MS,
    encoderWaitVerdict,
    shouldWaitForEncoder,
    waitForEncoderDrain,
    type EncoderWaitState,
} from './encoderBackpressure';

/** A healthy encoder, mid-wait, with a full queue. */
const waiting = (over: Partial<EncoderWaitState> = {}): EncoderWaitState => ({
    queueSize: 20,
    encoderState: 'configured',
    cancelRequested: false,
    encoderFailed: false,
    elapsedMs: 0,
    ...over,
});

describe('the two watermarks', () => {
    it('starts waiting only once the queue is past the high mark', () => {
        expect(shouldWaitForEncoder(ENCODE_QUEUE_HIGH_WATER)).toBe(false);
        expect(shouldWaitForEncoder(ENCODE_QUEUE_HIGH_WATER + 1)).toBe(true);
    });

    it('keeps waiting until the queue is below the low mark', () => {
        expect(encoderWaitVerdict(waiting({ queueSize: ENCODE_QUEUE_LOW_WATER }))).toBe('wait');
        expect(encoderWaitVerdict(waiting({ queueSize: ENCODE_QUEUE_LOW_WATER - 1 }))).toBe('proceed');
    });

    it('leaves room between them', () => {
        // Collapsed to one number, the loop waits again on the very next frame
        // and one pause becomes a stutter for the rest of the export.
        expect(ENCODE_QUEUE_LOW_WATER).toBeLessThan(ENCODE_QUEUE_HIGH_WATER);
    });
});

describe('what the frame loop does while the encoder catches up', () => {
    it('waits while a healthy queue is still draining', () => {
        expect(encoderWaitVerdict(waiting())).toBe('wait');
    });

    it('goes on once the queue has drained', () => {
        expect(encoderWaitVerdict(waiting({ queueSize: 0 }))).toBe('proceed');
    });

    it('reports a failed encoder even though its queue is empty', () => {
        // A `VideoEncoder` reports failure through a callback rather than by
        // throwing, so a queue that emptied *because the encoder died* looks
        // exactly like one that emptied because it kept up. Read the queue
        // first and the loop feeds frames to a dead encoder and finalises a
        // truncated file, reporting success.
        expect(encoderWaitVerdict(waiting({ queueSize: 0, encoderFailed: true })))
            .toBe('encoder-failed');
    });

    it('reports a closed encoder rather than waiting out the deadline', () => {
        // A closed encoder's queue never moves, so leaving this out turns an
        // error that is already known into a thirty-second hang.
        expect(encoderWaitVerdict(waiting({ queueSize: 50, encoderState: 'closed' })))
            .toBe('encoder-closed');
        expect(encoderWaitVerdict(waiting({ encoderState: 'unconfigured' })))
            .toBe('encoder-closed');
    });

    it('calls a long wait a cancellation when the user asked to stop', () => {
        // Consult the deadline first and someone who pressed Cancel during a
        // slow 4K encode is told the encoder stalled.
        expect(encoderWaitVerdict(waiting({ cancelRequested: true, elapsedMs: 999_999 })))
            .toBe('cancelled');
    });

    it('prefers the cancellation to the encoder error', () => {
        // Both can be true at once — cancelling closes the encoder. What the
        // user did is the better explanation of what happened.
        expect(encoderWaitVerdict(waiting({ cancelRequested: true, encoderFailed: true })))
            .toBe('cancelled');
    });

    it('fails only after the deadline has passed, not on it', () => {
        expect(encoderWaitVerdict(waiting({ elapsedMs: ENCODE_STALL_TIMEOUT_MS }))).toBe('wait');
        expect(encoderWaitVerdict(waiting({ elapsedMs: ENCODE_STALL_TIMEOUT_MS + 1 }))).toBe('stalled');
    });

    it('lets a queue that came good on the last tick through', () => {
        // The deadline is a backstop, not a race: a machine that was suspended
        // or paused for garbage collection must not fail an export whose queue
        // has in fact drained.
        expect(encoderWaitVerdict(waiting({ queueSize: 5, elapsedMs: 40_000 }))).toBe('proceed');
    });
});

describe('waitForEncoderDrain', () => {
    it('resolves immediately when queue is below high watermark', async () => {
        const encoder = {
            encodeQueueSize: ENCODE_QUEUE_HIGH_WATER,
            state: 'configured' as const,
            addEventListener: () => {},
            removeEventListener: () => {},
        } as unknown as VideoEncoder;

        await expect(waitForEncoderDrain({
            encoder,
            isCancelled: () => false,
            getError: () => null,
        })).resolves.toBeUndefined();
    });

    it('rejects when cancel is requested during wait', async () => {
        const encoder = {
            encodeQueueSize: ENCODE_QUEUE_HIGH_WATER + 5,
            state: 'configured' as const,
            addEventListener: () => {},
            removeEventListener: () => {},
        } as unknown as VideoEncoder;

        await expect(waitForEncoderDrain({
            encoder,
            isCancelled: () => true,
            getError: () => null,
        })).rejects.toThrow('Export cancelled');
    });

    it('rejects when encoder reports error', async () => {
        const encoder = {
            encodeQueueSize: ENCODE_QUEUE_HIGH_WATER + 5,
            state: 'configured' as const,
            addEventListener: () => {},
            removeEventListener: () => {},
        } as unknown as VideoEncoder;

        const customErr = new Error('Hardware encoder dropped');
        await expect(waitForEncoderDrain({
            encoder,
            isCancelled: () => false,
            getError: () => customErr,
        })).rejects.toThrow('Hardware encoder dropped');
    });
});
