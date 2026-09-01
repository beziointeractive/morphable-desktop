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
 * A promise that is not allowed to wait for ever.
 *
 * Media elements are the reason this exists. An `<img>` or a `<video>` handed a
 * file it cannot make sense of usually fires `error` — but not always: a
 * truncated container, a codec the platform half-recognises, or a source that
 * stalls mid-transfer can leave an element that has fired neither `load` nor
 * `error` and never will. Every one of the media hook's promises was built on
 * those two events alone, so any of them could hang, and the caller awaiting it
 * hangs with it.
 *
 * A deadline rather than a cancellation, deliberately. Nothing here can stop a
 * decoder that has stopped answering; what it can do is stop *waiting* for one,
 * so the caller gets a refusal it can report instead of silence it cannot.
 */
export function withDeadline<T>(
    work: Promise<T>,
    milliseconds: number,
    describe: string,
): Promise<T> {
    let timer: ReturnType<typeof setTimeout>;

    const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(
            () => reject(new Error(`${describe} did not answer within ${milliseconds}ms.`)),
            milliseconds,
        );
    });

    // Cleared on both outcomes, so a resolved promise does not hold a timer —
    // and, in a test environment, does not hold the event loop open past the
    // test that made it.
    return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}
