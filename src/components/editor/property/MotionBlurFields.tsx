/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { NumericSliderField } from './NumericSliderField';
import { Section } from './Section';

interface MotionBlurFieldsProps {
    /** Absent is off, which is what an animation authored before this carries. */
    enabled: boolean | undefined;
    intensity: number;
    onEnabledChange: (enabled: boolean) => void;
    onIntensityChange: (intensity: number) => void;
    /** Full width for the staging form, tightened up on an animation card. */
    size?: 'staging' | 'card';
}

/** The card's slider row is denser than the staging form's, matching its neighbours. */
const CARD_SLIDER = {
    className: 'space-y-1 pt-1',
    readoutClassName: 'text-xs tabular-nums text-muted-foreground',
    controlsClassName: 'flex items-center gap-2',
    inputClassName: 'h-7 w-14 text-xs px-1.5 text-right tabular-nums',
} as const;

/**
 * The motion-blur switch a travelling animation carries, and how hard it blurs.
 *
 * One component for every place a move is edited — the two staging forms and
 * the card on an existing animation — so they cannot drift into offering
 * different ranges for the same value.
 *
 * It brings its own Effects heading rather than leaving each host to add one,
 * which is what keeps every one of them saying the same word. That word matches
 * the section a text animation keeps its own motion blur under, so the control
 * is found in the same place whichever kind of animation is open.
 *
 * The intensity is hidden rather than disabled while the switch is off, for the
 * reason that section gives: an inert control in a narrow panel is a row the
 * user has to learn to ignore.
 */
export function MotionBlurFields({
    enabled,
    intensity,
    onEnabledChange,
    onIntensityChange,
    size = 'staging',
}: MotionBlurFieldsProps) {
    return (
        <Section title="Effects">
            <div className="flex items-center justify-between">
                <Label className="text-xs">Motion Blur</Label>
                <Switch checked={enabled ?? false} onCheckedChange={onEnabledChange} />
            </div>
            {enabled && (
                <NumericSliderField
                    label="Intensity"
                    value={intensity}
                    onChange={onIntensityChange}
                    property="motionBlurIntensity"
                    unit="%"
                    {...(size === 'card' ? CARD_SLIDER : {})}
                />
            )}
        </Section>
    );
}
