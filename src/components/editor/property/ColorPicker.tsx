/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { RgbColorPicker, RgbaColorPicker } from 'react-colorful';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Input } from '@/components/ui/input';
import { NumberInput } from '@/components/ui/number-input';
import { Pipette } from 'lucide-react';
import { clamp, cn } from '@/lib/core/utils';
import { alphaCheckerboard, formatHex, parseColor, type Rgb } from '@/lib/core/colorFormat';

/**
 * The editor's colour picker.
 *
 * It replaces `<input type="color">`, which could not do the two things this
 * panel needs. It had no alpha at all, so transparency had to be a separate
 * slider sitting beside the colour it belonged to; and on Windows it opens the
 * system colour dialog — a modal window that takes a beat to appear, hands back
 * one colour when it is dismissed, and shows its channels as RGB with no say
 * from us. Picking a colour is a thing you do by eye, twenty times in a row, so
 * the dialog was the wrong shape for the job whatever it cost.
 *
 * The square and the tracks are `react-colorful`, which has already settled the
 * parts that are only obvious once they are wrong — keeping a hue the colour
 * itself cannot carry, so dragging into the black corner and out again does not
 * come back red, and handling pointer capture, touch and keyboard on each
 * control. What is built here is the rest of the field: the swatch that opens
 * it, the screen sampler, and the boxes that read the value out.
 */

/**
 * The browser's screen colour sampler, where the platform has one.
 *
 * Chromium has shipped it since 95 and the desktop build runs on Chromium, so
 * in practice it is always there; it is still asked for rather than assumed,
 * because a missing button is a smaller failure than one that is offered and
 * does nothing.
 */
declare global {
    interface Window {
        EyeDropper?: new () => { open(options?: { signal?: AbortSignal }): Promise<{ sRGBHex: string }> };
    }
}

/** How tall the popover's fields are told to be, so the bottom row lines up. */
const FIELD_HEIGHT = 'h-7';

/** Height of the picking area, the one part of it sized from outside. */
const PICKER_HEIGHT = 190;

const FORMATS = ['hex', 'rgb'] as const;
type ColorFormat = typeof FORMATS[number];

/** The three boxes the RGB view offers, each adjustable on its own. */
const CHANNELS = [
    { key: 'r', label: 'Red' },
    { key: 'g', label: 'Green' },
    { key: 'b', label: 'Blue' },
] as const satisfies readonly { key: keyof Rgb; label: string }[];

/** What an unreadable value falls back to, so the controls always have a place. */
const BLACK: Rgb = { r: 0, g: 0, b: 0 };

export interface ColorPickerProps {
    /** The colour, without alpha: `#rrggbb`. */
    value: string;
    /**
     * Opacity of this colour, 0-1, or absent where the property has none.
     *
     * Absent drops the alpha track and the percentage box rather than showing
     * them disabled — a colour that cannot fade should not appear to offer it.
     */
    alpha?: number;
    /** Receives each colour the gesture passes through, at most once a frame. */
    onChange: (hex: string) => void;
    onAlphaChange?: (alpha: number) => void;
    /** Trigger swatch classes, so a caller can size it into its own row. */
    className?: string;
    disabled?: boolean;
    'aria-label'?: string;
}

/**
 * What an alpha may be, and how it is shown.
 *
 * A hard domain rather than a slider's comfortable range: everything else in
 * the editor lets a typed number past the control's bounds on purpose, because
 * a scale of 8 or a corner radius of 150 is unusual rather than meaningless.
 * An alpha outside nought-to-one is meaningless — there is no more opaque than
 * opaque — so this is one of the few places the box refuses what it is given.
 */
const MIN_ALPHA = 0;
const MAX_ALPHA = 1;
/** Alphas are stored as a fraction and shown as a percentage. */
const ALPHA_PERCENT = 100;

export function ColorPicker({
    value,
    alpha,
    onChange,
    onAlphaChange,
    className,
    disabled,
    'aria-label': ariaLabel = 'Pick a colour',
}: ColorPickerProps) {
    const [open, setOpen] = useState(false);
    const [format, setFormat] = useState<ColorFormat>('hex');
    const [textDraft, setTextDraft] = useState<string | null>(null);

    const rgb = parseColor(value)?.rgb ?? BLACK;
    const hex = formatHex(rgb);
    const shownAlpha = alpha ?? 1;
    /**
     * The alpha as the library will hand it back.
     *
     * `hsvaToRgba` rounds alpha to two decimals, so a stored opacity carrying
     * more than that — `#rrggbbaa` parses to eighths of a percent, 0x80 giving
     * 0.50196… — never comes back equal to what went in. The comparison below
     * then read every drag as an alpha change, wrote both halves on every
     * frame, and left the two writes alternating history keys so neither could
     * coalesce. Rounding here costs less than a hundredth of a percent of
     * opacity and nothing on screen.
     */
    const pickerAlpha = Math.round(shownAlpha * 100) / 100;

    // One write per frame, however fast the pointer moves. Each one is a store
    // write, a history entry and a canvas re-render, and a drag produces them
    // faster than the result can be seen. The picker holds its own state while
    // this settles, so none of the gesture lags behind the pointer.
    const pending = useRef<{ hex?: string; alpha?: number }>({});
    const frame = useRef<number | null>(null);
    const callbacks = useRef({ onChange, onAlphaChange });
    callbacks.current = { onChange, onAlphaChange };

    useEffect(() => () => {
        if (frame.current !== null) cancelAnimationFrame(frame.current);
    }, []);

    const schedule = useCallback((next: { hex?: string; alpha?: number }) => {
        pending.current = { ...pending.current, ...next };
        if (frame.current !== null) return;
        frame.current = requestAnimationFrame(() => {
            frame.current = null;
            const { hex: nextHex, alpha: nextAlpha } = pending.current;
            pending.current = {};
            if (nextHex !== undefined) callbacks.current.onChange(nextHex);
            if (nextAlpha !== undefined) callbacks.current.onAlphaChange?.(nextAlpha);
        });
    }, []);

    const canSample = typeof window !== 'undefined' && window.EyeDropper !== undefined;

    const sample = async (): Promise<void> => {
        if (!window.EyeDropper) return;
        try {
            const { sRGBHex } = await new window.EyeDropper().open();
            const picked = parseColor(sRGBHex);
            if (picked) onChange(formatHex(picked.rgb));
        } catch {
            // Dismissing the sampler rejects, and dismissing it means the user
            // picked nothing — which is not a failure to report.
        }
    };

    /** Reads the hex box back, accepting anything that names a colour. */
    const commitText = (): void => {
        const raw = textDraft;
        setTextDraft(null);
        if (raw === null) return;
        const trimmed = raw.trim();
        if (!trimmed) return;
        // A bare `12, 34, 56` is what the channel boxes read out, so it is what
        // gets pasted back; anything else already names a colour on its own.
        const parsed = parseColor(/^[\d.\s,]+$/.test(trimmed) ? `rgb(${trimmed})` : trimmed);
        if (!parsed) return;
        onChange(formatHex(parsed.rgb));
        // An alpha typed as part of the colour is honoured where there is
        // somewhere to put it — `#00000080` is a whole answer, not two.
        // Whether an alpha was *written*, not whether it happens to differ
        // from opaque. Testing the value dropped `#rrggbbff` on the floor, so
        // on a 30% fill, typing a fully-opaque eight-digit hex changed the
        // colour and left the opacity at 30% — the one thing that form of the
        // value unambiguously asks for.
        if (onAlphaChange && parsed.hasAlpha) onAlphaChange(parsed.alpha);
    };

    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
                <button
                    type="button"
                    disabled={disabled}
                    aria-label={ariaLabel}
                    className={cn(
                        'border border-border dark:bg-input/60 h-7 w-full shrink-0 rounded-[2px] p-0.5',
                        'shadow-xs transition-[color,box-shadow] outline-none cursor-pointer overflow-hidden',
                        'focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[2px]',
                        'disabled:pointer-events-none disabled:opacity-50',
                        className,
                    )}
                >
                    <span className="block h-full w-full rounded-[1px]" style={alphaCheckerboard(6)}>
                        <span
                            className="block h-full w-full rounded-[1px]"
                            style={{
                                background: `rgba(${Math.round(rgb.r)}, ${Math.round(rgb.g)}, ${Math.round(rgb.b)}, ${shownAlpha})`,
                            }}
                        />
                    </span>
                </button>
            </PopoverTrigger>
            <PopoverContent
                align="start"
                sideOffset={6}
                // A click on the canvas while picking is the user checking the
                // result against the artwork, not asking for the picker to go.
                onPointerDownOutside={(event) => {
                    const target = event.target as HTMLElement | null;
                    if (target?.closest('canvas, .konvajs-content')) event.preventDefault();
                }}
                className="w-72 space-y-2.5 p-2.5 z-100"
            >
                {/* Told its size from here and left alone otherwise: the
                    library ships the rest of its own styling. */}
                {alpha === undefined ? (
                    <RgbColorPicker
                        color={rgb}
                        onChange={(next) => schedule({ hex: formatHex(next) })}
                        style={{ width: '100%', height: PICKER_HEIGHT }}
                    />
                ) : (
                    <RgbaColorPicker
                        color={{ ...rgb, a: pickerAlpha }}
                        // Only the half that moved is reported. The library
                        // hands back the whole colour on every drag, and a
                        // caller that keeps its colour and its opacity in one
                        // object rebuilds the second write from the state
                        // before the first — so an opacity that had not
                        // changed was written back over the colour that came
                        // with it, and the swatch never left where it started.
                        //
                        // Compared against the rounded value the library was
                        // given, which is what it returns untouched when the
                        // alpha track is not the thing being dragged.
                        onChange={(next) => schedule(next.a === pickerAlpha
                            ? { hex: formatHex(next) }
                            : { hex: formatHex(next), alpha: next.a })}
                        style={{ width: '100%', height: PICKER_HEIGHT }}
                    />
                )}

                <div className="flex items-center gap-1.5">
                    {canSample && (
                        <button
                            type="button"
                            onClick={sample}
                            title="Pick a colour from the screen"
                            aria-label="Pick a colour from the screen"
                            className={cn(
                                FIELD_HEIGHT,
                                'flex w-7 shrink-0 items-center justify-center rounded-[2px] border border-border',
                                'text-muted-foreground hover:text-foreground hover:bg-accent/60 cursor-pointer',
                            )}
                        >
                            <Pipette className="h-3.5 w-3.5" />
                        </button>
                    )}
                    {/* Hex first, and this button is the whole of the way to
                        anything else — a design file is written in hex. */}
                    <button
                        type="button"
                        onClick={() => {
                            setTextDraft(null);
                            setFormat(FORMATS[(FORMATS.indexOf(format) + 1) % FORMATS.length]);
                        }}
                        className={cn(
                            FIELD_HEIGHT,
                            'shrink-0 rounded-[2px] border border-border px-1.5 text-[10px] font-semibold uppercase',
                            'text-muted-foreground hover:text-foreground hover:bg-accent/60 cursor-pointer',
                        )}
                        title="Switch colour format"
                    >
                        {format}
                    </button>

                    {format === 'hex' ? (
                        <Input
                            value={textDraft ?? hex.toUpperCase()}
                            onChange={(event) => setTextDraft(event.target.value)}
                            onBlur={commitText}
                            onKeyDown={(event) => {
                                if (event.key === 'Enter') event.currentTarget.blur();
                                if (event.key === 'Escape') {
                                    // The box keeps focus, so the key has to be
                                    // stopped here or the canvas takes it as
                                    // well and blurs the field out from under
                                    // the user who was only abandoning an edit.
                                    event.stopPropagation();
                                    setTextDraft(null);
                                }
                            }}
                            className={cn(FIELD_HEIGHT, 'min-w-0 flex-1 text-xs tabular-nums uppercase')}
                            spellCheck={false}
                        />
                    ) : (
                        // A box per channel rather than one line of three
                        // numbers, so each can be dragged on its own — which is
                        // how a colour actually gets nudged.
                        CHANNELS.map(({ key, label }) => (
                            <NumberInput
                                key={key}
                                type="number"
                                value={Math.round(rgb[key])}
                                onChange={(event) => {
                                    const next = parseFloat(event.target.value);
                                    if (Number.isNaN(next)) return;
                                    onChange(formatHex({ ...rgb, [key]: next }));
                                }}
                                min={0}
                                max={255}
                                // A channel runs 0-255, so the default two
                                // pixels per step would ask for half a screen
                                // of travel to cross one.
                                scrubSensitivity={1}
                                aria-label={label}
                                title={`${label} — drag to adjust`}
                                className="min-w-0 flex-1 text-xs tabular-nums"
                            />
                        ))
                    )}

                    {alpha !== undefined && (
                        <NumberInput
                            type="number"
                            value={Math.round(shownAlpha * ALPHA_PERCENT)}
                            onChange={(event) => {
                                const percent = parseFloat(event.target.value);
                                if (Number.isNaN(percent)) return;
                                // Clamped, unlike a typed length or a scale.
                                // `min`/`max` below bound the *drag* only —
                                // `scrubBounds` reads them and the typed path
                                // never did — so typing 500 here stored an
                                // alpha of 5. Invisible, because `formatHex`
                                // gives the six-digit form for any alpha at or
                                // above 1: the swatch read opaque and looked
                                // opaque, and animating that fill to
                                // transparent then showed nothing at all for
                                // the first four fifths of the animation.
                                //
                                // Opacity is the case the range *is* the
                                // meaning. A scale past its slider is unusual;
                                // an alpha past 1 is not a value.
                                onAlphaChange?.(clamp(percent / 100, MIN_ALPHA, MAX_ALPHA));
                            }}
                            min={MIN_ALPHA * ALPHA_PERCENT}
                            max={MAX_ALPHA * ALPHA_PERCENT}
                            suffix="%"
                            scrubSensitivity={1}
                            aria-label="Opacity"
                            title="Opacity — drag to adjust"
                            wrapperClassName="w-14 shrink-0"
                            className="text-xs tabular-nums"
                        />
                    )}
                </div>
            </PopoverContent>
        </Popover>
    );
}
