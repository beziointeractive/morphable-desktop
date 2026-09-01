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
 * Reading and writing the ways a colour can be spelled.
 *
 * A colour reaches the editor as whatever was typed, pasted, sampled from the
 * screen or saved by an older build — three, four, six or eight hex digits,
 * `rgb()`, `rgba()`, a CSS name — and every control that shows one needs it as
 * channels and an alpha. This is the one place that translation happens.
 *
 * Separate from `colorHelper`, which is about what the canvas paints with.
 */

export interface Rgb {
    /** 0-255, not necessarily whole: a conversion is rounded when it is written. */
    r: number;
    g: number;
    b: number;
}

export interface ParsedColor {
    rgb: Rgb;
    /** 0-1. A colour written without one is opaque. */
    alpha: number;
    /**
     * Whether the alpha was written down, as against defaulted to opaque.
     *
     * `#rrggbb` and `#rrggbbff` both parse to alpha 1, and a caller that writes
     * the alpha through to an opacity property has to tell them apart: the
     * first says nothing about opacity and must leave a deliberate transparency
     * alone, the second is asking for fully opaque and must clear it.
     */
    hasAlpha: boolean;
}

const HEX_PATTERN = /^#?([0-9a-f]{3,8})$/i;
const RGB_PATTERN = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+)(%?))?\s*\)$/i;

function clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, value));
}

/** Two hex digits for a 0-255 channel. */
function hexPair(channel: number): string {
    return Math.round(clamp(channel, 0, 255)).toString(16).padStart(2, '0');
}

/**
 * Reads any colour the editor can hold, or null when it reads as nothing.
 *
 * Null rather than a fallback colour, because the callers differ on what an
 * unreadable value means: a text box being typed into wants to wait, and a
 * stored property wants its own default.
 */
export function parseColor(input: string | null | undefined): ParsedColor | null {
    if (!input) return null;
    const value = input.trim();
    if (!value) return null;
    return parseLiteral(value) ?? parseNamedColor(value);
}

/** The two forms written down directly: hex digits and `rgb()`/`rgba()`. */
function parseLiteral(value: string): ParsedColor | null {
    const hex = value.match(HEX_PATTERN);
    if (hex) {
        const digits = hex[1];
        // 3 and 4 digit forms double each digit; 6 and 8 are already channels.
        if (digits.length === 3 || digits.length === 4) {
            const [r, g, b, a] = digits.split('');
            return {
                rgb: { r: parseInt(r + r, 16), g: parseInt(g + g, 16), b: parseInt(b + b, 16) },
                alpha: a === undefined ? 1 : parseInt(a + a, 16) / 255,
                hasAlpha: a !== undefined,
            };
        }
        if (digits.length === 6 || digits.length === 8) {
            return {
                rgb: {
                    r: parseInt(digits.slice(0, 2), 16),
                    g: parseInt(digits.slice(2, 4), 16),
                    b: parseInt(digits.slice(4, 6), 16),
                },
                alpha: digits.length === 8 ? parseInt(digits.slice(6, 8), 16) / 255 : 1,
                hasAlpha: digits.length === 8,
            };
        }
        return null;
    }

    const rgb = value.match(RGB_PATTERN);
    if (rgb) {
        const alpha = rgb[4] === undefined
            ? 1
            : clamp(parseFloat(rgb[4]) / (rgb[5] === '%' ? 100 : 1), 0, 1);
        return {
            rgb: {
                r: clamp(parseFloat(rgb[1]), 0, 255),
                g: clamp(parseFloat(rgb[2]), 0, 255),
                b: clamp(parseFloat(rgb[3]), 0, 255),
            },
            alpha,
            hasAlpha: rgb[4] !== undefined,
        };
    }

    return null;
}

/**
 * Anything else — `red`, `hsl(...)`, `color(display-p3 ...)` — resolved by
 * handing it to a canvas and reading back what it made of it.
 *
 * Returns null where there is no canvas to ask, which is every headless test:
 * the caller is parsing user input, and refusing it is better than inventing a
 * colour the browser never agreed to.
 */
function parseNamedColor(value: string): ParsedColor | null {
    try {
        const context = document.createElement('canvas').getContext('2d');
        if (!context) return null;
        // A value the canvas rejects leaves `fillStyle` where it was, so it is
        // told apart from an accepted one by asking twice from two different
        // starting points and seeing whether the answers agree.
        context.fillStyle = '#000000';
        context.fillStyle = value;
        const resolved = context.fillStyle;
        context.fillStyle = '#ffffff';
        context.fillStyle = value;
        if (context.fillStyle !== resolved) return null;
        // Canvas normalises to `#rrggbb` or `rgba(...)`, both of which the
        // literal parser reads — and neither of which comes back here.
        return parseLiteral(resolved);
    } catch {
        return null;
    }
}

/** `#rrggbb`, or `#rrggbbaa` when an alpha below 1 is given. */
export function formatHex(rgb: Rgb, alpha?: number): string {
    const base = `#${hexPair(rgb.r)}${hexPair(rgb.g)}${hexPair(rgb.b)}`;
    // Opaque for anything that is not a number, NaN included: an alpha derived
    // from a property that turned out to be absent divides to NaN, and clamping
    // that yields NaN too — which would be written out as the digits "NaN" and
    // read back by nothing.
    if (!Number.isFinite(alpha) || (alpha as number) >= 1) return base;
    return `${base}${hexPair(clamp(alpha as number, 0, 1) * 255)}`;
}

/**
 * Whether two alphas are the same alpha as far as a hex string can tell.
 *
 * A hex carries an alpha in one byte, so a stored 0.5 is written `80` — 128 —
 * and read back as 128/255, which is 0.50196 and not 0.5. Anything comparing
 * the two directly sees a change that is only the round trip: the hex box
 * committed that difference as a fresh opacity write, and a fresh undo entry,
 * every time someone edited the colour and left the transparency alone.
 *
 * The comparison has to happen at the byte, because that is the resolution the
 * value was written at. It is a one-shot difference rather than a drift —
 * 0.50196 × 255 is exactly 128 — but a no-op edit on the undo stack is a defect
 * whether or not it compounds.
 */
export function sameAlphaByte(a: number | undefined, b: number | undefined): boolean {
    const byte = (alpha: number | undefined) => hexPair(clamp(alpha ?? 1, 0, 1) * 255);
    return byte(a) === byte(b);
}

/**
 * The six hex digits a colour is shown as, without the hash.
 *
 * The label beside every colour swatch. It was a second parser living in the
 * property panel — `toHex`, which reached for a canvas element to resolve
 * anything it did not recognise, so nothing that used it could be exercised
 * without a browser. Its failure answer was worse than it looked: a rejected
 * assignment leaves a fresh 2D context's `fillStyle` at black, so an
 * unparseable colour was labelled `000000` rather than reported.
 *
 * Answers with the digits of what the swatch beside it paints, and with nothing
 * at all when there is no colour to name — an empty label is honest where a
 * confident wrong one is not.
 */
export function hexDigits(color: string | null | undefined): string {
    const parsed = parseColor(color);
    return parsed ? formatHex(parsed.rgb).slice(1) : '';
}

/** The same colour at a given alpha, whatever alpha it was written with. */
export function withAlpha(color: string, alpha: number): string {
    const parsed = parseColor(color);
    return parsed ? formatHex(parsed.rgb, alpha) : color;
}

/**
 * A colour a fraction of the way from one to another, through the alpha channel.
 *
 * Both ends come back exact rather than as a rounding of themselves, which is
 * what lets a finished animation compose as the identity: a unit that has
 * settled has to be painted the object's own colour, not a near-miss of it.
 *
 * An unreadable end is treated as its counterpart, so a colour nobody can read
 * holds the mix still rather than dragging it towards one nobody chose.
 */
export function mixColors(from: string, to: string, t: number): string {
    const start = parseColor(from);
    const end = parseColor(to);
    if (!start) return to;
    if (!end) return from;

    const at = clamp(t, 0, 1);
    const between = (a: number, b: number) => a + (b - a) * at;
    return formatHex(
        {
            r: between(start.rgb.r, end.rgb.r),
            g: between(start.rgb.g, end.rgb.g),
            b: between(start.rgb.b, end.rgb.b),
        },
        between(start.alpha, end.alpha),
    );
}

/**
 * The colour a swatch shows, over the checkerboard that stands for nothing.
 *
 * Built here rather than inline so every swatch that has to stand for a
 * partly transparent colour draws the same thing behind it.
 */
export function alphaCheckerboard(size = 8): {
    backgroundImage: string;
    backgroundSize: string;
    backgroundPosition: string;
} {
    const half = size / 2;
    return {
        backgroundImage:
            'linear-gradient(45deg, #8a8a8a 25%, transparent 25%),' +
            'linear-gradient(-45deg, #8a8a8a 25%, transparent 25%),' +
            'linear-gradient(45deg, transparent 75%, #8a8a8a 75%),' +
            'linear-gradient(-45deg, transparent 75%, #8a8a8a 75%)',
        backgroundSize: `${size}px ${size}px`,
        backgroundPosition: `0 0, 0 ${half}px, ${half}px -${half}px, -${half}px 0`,
    };
}
