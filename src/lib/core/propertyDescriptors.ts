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
 * What each property's controls offer: range, step and the value to show when
 * the object has not set one.
 *
 * There was no such table, and three surfaces each spelled the numbers out for
 * themselves — the staging form, the animation card and the Properties tab —
 * so the same property was offered three different ranges depending on which
 * one the user happened to be looking at. `scale` stopped at 3 on the tab and
 * at 5 on the card; `cornerRadius` reached 200 on three surfaces and 100 on the
 * fourth, so a radius set on the tab could not be animated to; `skewX` clamped
 * on one surface and not on the others, so a skew of 140 set on the tab became
 * 90 the moment it was animated. Every one of those is one table away.
 *
 * THE DOCUMENT IS AUTHORITATIVE. Nothing here is applied to stored values, and
 * nothing on the write path clamps them: a project carrying a `cornerRadius` of
 * 150 renders it and saves it whatever this table says a control may offer. The
 * one thing that does move such a value is dragging the slider showing it,
 * which lands it inside the range — that is the drag doing its job, and it is
 * intended.
 */

/** The comfortable range a slider draws, which typing may exceed. */
export interface SoftRange {
    min: number;
    max: number;
}

/**
 * The range outside which a value is not merely unusual but meaningless.
 *
 * Present on very few properties, and every one of them has to earn it in a
 * comment. An opacity above 1 is not a more opaque opacity; a negative width is
 * not a narrower object. That is the test — not "would a big number look odd",
 * which is what a soft range is for.
 */
export interface HardRange {
    min?: number;
    max?: number;
}

export interface PropertyDescriptor {
    /**
     * What the slider offers. Typing past it is allowed and deliberate.
     *
     * Optional, with `step` and `unset`, because not every property with a
     * legal range has a slider: `width` cannot be negative and has no
     * comfortable range at all. A descriptor carrying only `hard` says exactly
     * that, and inventing a soft range for it would be stating a preference
     * nobody holds.
     */
    soft?: SoftRange;
    /** What no route may write. */
    hard?: HardRange;
    /** Slider and stepper increment. */
    step?: number;
    /** What a control shows for an object that has not set the property. */
    unset?: number;
    /** Stored as a fraction, shown as a percentage, where the two differ. */
    displayScale?: number;
}

/** Alphas are stored nought-to-one and shown as a percentage. */
const PERCENT = 100;

/**
 * A measure that has no meaning below zero.
 *
 * Zero itself is legal for every one of these — a width of nought is a
 * deliberate resize, a stroke of nought is no stroke — so the floor is the
 * whole claim. Negative is not a smaller value of these things; it is not one
 * of these things.
 */
const NON_NEGATIVE: HardRange = { min: 0 };

/**
 * Every alpha in the editor, which share one rule.
 *
 * Fill, shadow, stroke, both SVG alphas and both gradient stops all reach the
 * same colour picker, and all of them mean the same thing.
 */
const ALPHA: PropertyDescriptor = {
    soft: { min: 0, max: 1 },
    // Earned: there is nothing more opaque than opaque, and the box that edits
    // these bounded only its drag — so a typed 500 stored an alpha of 5, which
    // was invisible because any alpha at or above 1 renders as fully opaque.
    hard: { min: 0, max: 1 },
    step: 0.01,
    unset: 1,
    displayScale: PERCENT,
};

/**
 * The table.
 *
 * On a null prototype, so that a property named after something on
 * `Object.prototype` cannot resolve to an inherited member. A bag of these is a
 * bag of user-facing names, and against a plain object literal `toString` and
 * `constructor` answer with functions — which every `?? fallback` downstream
 * then skips. The prototype does that for every access, including one that
 * bypasses the accessor below, which is why it is here rather than an own-key
 * test at the lookup.
 */
const DESCRIPTORS: Record<string, PropertyDescriptor> = Object.assign(
    Object.create(null) as Record<string, PropertyDescriptor>,
    {
        // No hard range: a scale below zero mirrors the object rather than
        // meaning nothing, and rotation and skew both wrap. Their soft ranges
        // are comfort, not law.
        scale: { soft: { min: 0.1, max: 5 }, step: 0.1, unset: 1 },
        skewX: { soft: { min: -90, max: 90 }, step: 1, unset: 0 },
        skewY: { soft: { min: -90, max: 90 }, step: 1, unset: 0 },

        cornerRadius: { soft: { min: 0, max: 100 }, step: 1, unset: 0, hard: NON_NEGATIVE },
        strokeWidth: { soft: { min: 0, max: 50 }, step: 0.5, unset: 1, hard: NON_NEGATIVE },
        shadowBlur: { soft: { min: 0, max: 50 }, step: 1, unset: 5, hard: NON_NEGATIVE },
        blur: { soft: { min: 0, max: 100 }, step: 1, unset: 0, hard: NON_NEGATIVE },
        backdropBlur: { soft: { min: 0, max: 100 }, step: 1, unset: 0, hard: NON_NEGATIVE },
        radialRadius: { soft: { min: 0.05, max: 2 }, step: 0.01, unset: 0.5, hard: NON_NEGATIVE },

        // The 3D tilt distance. Earned: at or below zero the eye sits on the
        // plane it is looking at, and there is no projection to be had — not a
        // nearer one. Above the soft range it is merely a longer lens, which is
        // why the ceiling is comfort and the floor is not.
        //
        // `rotateX` and `rotateY` are deliberately absent, for the reason
        // `rotate` is: they wrap, so any range on them would be a preference
        // nobody holds. The Transform section states its own, as it already
        // does for rotation.
        perspective: { soft: { min: 100, max: 4000 }, step: 10, unset: 800, hard: { min: 1 } },

        // Proportions. A volume of 1.4 is not a loud sound and an intensity of
        // 150% is not a stronger blur; both are a number the renderer will
        // carry to somewhere it cannot come back from.
        volume: { soft: { min: 0, max: 1 }, step: 0.01, unset: 1, displayScale: PERCENT, hard: { min: 0, max: 1 } },
        motionBlurIntensity: { soft: { min: 0, max: PERCENT }, step: 1, unset: 0, hard: { min: 0, max: PERCENT } },

        // Domain only: these have a floor and no slider anywhere to give them a
        // comfortable range.
        width: { hard: NON_NEGATIVE },
        height: { hard: NON_NEGATIVE },
        fontSize: { hard: NON_NEGATIVE },
        lineHeight: { hard: NON_NEGATIVE },
        mediaDelay: { hard: NON_NEGATIVE },
        mediaStopAt: { hard: NON_NEGATIVE },
        mediaStartOffset: { hard: NON_NEGATIVE },

        opacity: ALPHA,
        colorOpacity: ALPHA,
        shadowOpacity: ALPHA,
        strokeOpacity: ALPHA,
        svgFillOpacity: ALPHA,
        svgStrokeOpacity: ALPHA,
        gradientColor1Opacity: ALPHA,
        gradientColor2Opacity: ALPHA,
    } satisfies Record<string, PropertyDescriptor>,
);

/**
 * The descriptor for a property, or undefined where there is not one yet.
 *
 * Undefined rather than a default, deliberately. A control for a property this
 * table does not describe keeps the numbers it already has, so the table can be
 * filled in a property at a time without every unlisted control silently
 * acquiring a range nobody chose for it.
 */
export function describeProperty(property: string): PropertyDescriptor | undefined {
    return DESCRIPTORS[property];
}

/**
 * A value held to what the property actually permits.
 *
 * The soft range is not applied — that is the whole point of it. Only a hard
 * range bites, and only where one is declared, so this returns most values
 * untouched.
 */
export function holdToDomain(property: string, value: number): number {
    const hard = describeProperty(property)?.hard;
    if (!hard) return value;

    const floored = hard.min === undefined ? value : Math.max(value, hard.min);
    return hard.max === undefined ? floored : Math.min(floored, hard.max);
}

/** What a control shows for an object that has not set this property. */
export function unsetValue(property: string, fallback: number): number {
    return describeProperty(property)?.unset ?? fallback;
}
