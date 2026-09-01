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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { formatHex, parseColor, sameAlphaByte } from '@/lib/core/colorFormat';
import { ColorPicker } from './ColorPicker';

export interface ColorFieldProps {
    /** Put on the hex box, so a `<Label htmlFor>` outside can point at it. */
    id?: string;
    label?: string;
    /** Swatch colour — a `#rrggbb` value. */
    value: string;
    /** Text for the hex box, when it differs from the swatch. Empty reads as unset. */
    text?: string;
    placeholder?: string;
    /**
     * Opacity of this colour, 0-1, where the property has one.
     *
     * Passing it turns on the picker's alpha track and widens the hex box to
     * eight digits, so a colour and how much of it shows through are one value
     * in one place rather than a swatch and a slider that have to be found
     * separately and kept in agreement.
     */
    alpha?: number;
    onAlphaChange?: (alpha: number) => void;
    /** Receives each colour the user settles on, at most once per frame. */
    onChange: (hex: string) => void;
    /** Called when the hex box is committed empty, where that is meaningful. */
    onClear?: () => void;
    className?: string;
    labelClassName?: string;
    swatchClassName?: string;
    textClassName?: string;
}

/**
 * Colour swatch and hex box, the pair the property panel uses for every colour.
 *
 * Three things it does that the hand-written copies did not:
 *
 * The swatch opens {@link ColorPicker} rather than the system colour dialog, so
 * a colour is chosen by dragging over a square that updates as the pointer
 * moves, and a property that carries an opacity offers it there too.
 *
 * A picked colour arrives faster than the display refreshes, and each one used
 * to run a store write, a history entry and a re-render of the whole panel and
 * canvas. They are coalesced to one per frame, which is as often as the result
 * can be seen.
 *
 * The hex box keeps what is being typed to itself until it reads as a colour.
 * Writing every keystroke through meant "#", "#f", "#ff" each reached the object
 * and the undo stack, and the canvas rendered whatever the browser made of them.
 */
export function ColorField({
    id,
    label,
    value,
    text,
    placeholder,
    alpha,
    onAlphaChange,
    onChange,
    onClear,
    className = '',
    labelClassName = 'text-xs',
    swatchClassName = 'h-8 w-14',
    textClassName = 'h-8 flex-1',
}: ColorFieldProps) {
    const [textDraft, setTextDraft] = useState<string | null>(null);

    const pendingRef = useRef<string | null>(null);
    const frameRef = useRef<number | null>(null);
    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;

    useEffect(() => () => {
        if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    }, []);

    const schedule = useCallback((hex: string) => {
        pendingRef.current = hex;
        if (frameRef.current !== null) return;
        frameRef.current = requestAnimationFrame(() => {
            frameRef.current = null;
            const next = pendingRef.current;
            pendingRef.current = null;
            if (next !== null) onChangeRef.current(next);
        });
    }, []);

    const flush = useCallback(() => {
        if (frameRef.current === null) return;
        cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
        const next = pendingRef.current;
        pendingRef.current = null;
        if (next !== null) onChangeRef.current(next);
    }, []);

    // What the box reads when it is not being typed in: the colour, carrying
    // its opacity as the last two digits where it has one to carry.
    const shown = text ?? value;
    const parsedShown = parseColor(shown);
    const display = parsedShown ? formatHex(parsedShown.rgb, alpha) : shown;

    const handleTextInput = (next: string) => {
        setTextDraft(next);
        const parsed = parseColor(next);
        if (parsed) schedule(formatHex(parsed.rgb));
    };

    const commitText = () => {
        const raw = (textDraft ?? '').trim();
        setTextDraft(null);
        if (textDraft === null) return;
        if (raw === '') {
            onClear?.();
            return;
        }
        const parsed = parseColor(raw);
        if (!parsed) return;
        flush();
        onChangeRef.current(formatHex(parsed.rgb));
        // Eight digits are one answer, not two: the alpha the user typed lands
        // on the opacity property rather than being dropped on the floor.
        // Whether an alpha was *written*, not whether it happens to differ
        // from opaque. Testing the value dropped `#rrggbbff` on the floor, so
        // on a 30% fill, typing a fully-opaque eight-digit hex changed the
        // colour and left the opacity at 30% — the one thing that form of the
        // value unambiguously asks for.
        // Only when it names a different byte. The box *shows* the stored
        // opacity as the last two digits, and a hex byte cannot hold 0.5
        // exactly — it writes 128 and reads back 0.50196 — so committing an
        // unchanged alpha wrote a value that differed from the stored one and
        // put a no-op on the undo stack, every time the colour was edited and
        // the transparency left alone.
        if (onAlphaChange && parsed.hasAlpha && !sameAlphaByte(parsed.alpha, alpha)) {
            onAlphaChange(parsed.alpha);
        }
    };

    return (
        <div className={className}>
            {label !== undefined && <Label htmlFor={id} className={labelClassName}>{label}</Label>}
            <div className="flex gap-2">
                {/* The picker's own writes go straight through: it already
                    holds them to one a frame, and routing them through this
                    field's queue would only add a second frame of lag. */}
                <ColorPicker
                    value={parsedShown ? formatHex(parsedShown.rgb) : value}
                    alpha={alpha}
                    onChange={onChange}
                    onAlphaChange={onAlphaChange}
                    className={swatchClassName}
                    aria-label={label ? `Pick ${label.toLowerCase()}` : 'Pick a colour'}
                />
                <Input
                    id={id}
                    type="text"
                    value={textDraft ?? display}
                    placeholder={placeholder}
                    onChange={(e) => handleTextInput(e.target.value)}
                    onBlur={commitText}
                    onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                    className={textClassName}
                    spellCheck={false}
                />
            </div>
        </div>
    );
}
