/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useRef } from 'react';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import {
    TEXT_ANIM_KINDS,
    TEXT_ANIM_MODES,
    TEXT_ANIM_ORDERS,
    TEXT_ANIM_RESOLUTIONS,
    type TextAnimSpec,
} from '@/engine/Types';
import {
    TEXT_ANIM_KIND_LABELS,
    TEXT_ANIM_MODE_LABELS,
    TEXT_ANIM_ORDER_LABELS,
    TEXT_ANIM_RESOLUTION_LABELS,
} from '@/lib/text/textAnimSpec';
import {
    BOUNCE_MAX_FREQUENCY,
    BOUNCE_MIN_FREQUENCY,
    POSITION_MAX_PERCENT,
    ROTATION_MAX_DEGREES,
    SCALE_MAX,
    SCALE_MIN,
    SCALE_SLIDER_MAX,
    SHADOW_MAX_BLUR_PX,
    SHADOW_MAX_OFFSET_PX,
} from '@/lib/text/textAnimConstants';
import { PERCENT } from '@/lib/core/constants';
import { ColorField } from './ColorField';
import { DirectionPad } from './DirectionPad';
import { NumericSliderField } from './NumericSliderField';
import { Section } from './Section';

type SliderField =
    | 'offset'
    | 'positionX'
    | 'positionY'
    | 'scale'
    | 'rotation'
    | 'elasticity'
    | 'stagger'
    | 'bounceFrequency'
    | 'bounceAmplitude'
    | 'bounceDecay'
    | 'fadeIntensity'
    | 'motionBlurIntensity'
    | 'colorTransition'
    | 'shadowBlur'
    | 'shadowOffsetX'
    | 'shadowOffsetY'
    | 'shadowTransition';

interface NumericBounds {
    min: number;
    max: number;
    step: number;
    decimals: number;
    unit?: string;
    clamp: boolean;
    /** Widens the number box past the slider, for a range a slider cannot hold. */
    inputMax?: number;
}

/** Bounds shared by every percentage in the spec. */
const PERCENT_FIELD: NumericBounds = { min: 0, max: 100, step: 1, decimals: 0, unit: '%', clamp: true };

/** Frequency counts bounces rather than measuring one, so it carries no unit. */
const FREQUENCY_FIELD: NumericBounds = {
    min: BOUNCE_MIN_FREQUENCY,
    max: BOUNCE_MAX_FREQUENCY,
    step: 1,
    decimals: 0,
    clamp: true,
};

/** Signed, and allowed past 100: a unit can start well outside the object's box. */
const POSITION_FIELD: NumericBounds = {
    min: -POSITION_MAX_PERCENT,
    max: POSITION_MAX_PERCENT,
    step: 1,
    decimals: 1,
    unit: '%',
    clamp: true,
};

/**
 * A multiplier rather than a percentage, matching how the object's own scale
 * reads. The slider stops well short of the ceiling so ordinary values stay
 * reachable; anything larger is typed into the box.
 */
const SCALE_FIELD: NumericBounds = {
    min: SCALE_MIN,
    max: SCALE_SLIDER_MAX,
    step: 0.05,
    decimals: 2,
    unit: 'x',
    clamp: true,
    inputMax: SCALE_MAX,
};

/**
 * Pixels in the object's own units, so a shadow keeps its shape at every zoom.
 * The sliders stop well short of the ceiling, which is there to catch a typo in
 * the number box rather than to express taste.
 */
const BLUR_FIELD: NumericBounds = {
    min: 0,
    max: 60,
    step: 1,
    decimals: 0,
    unit: 'px',
    clamp: true,
    inputMax: SHADOW_MAX_BLUR_PX,
};

const OFFSET_FIELD: NumericBounds = {
    min: -60,
    max: 60,
    step: 1,
    decimals: 0,
    unit: 'px',
    clamp: true,
    inputMax: SHADOW_MAX_OFFSET_PX,
};

const ROTATION_FIELD: NumericBounds = {
    min: -ROTATION_MAX_DEGREES,
    max: ROTATION_MAX_DEGREES,
    step: 1,
    decimals: 0,
    unit: '°',
    clamp: true,
};

const READOUT_CLASS = 'text-xs tabular-nums text-muted-foreground';
const CONTROLS_CLASS = 'flex items-center gap-2';
const INPUT_CLASS = 'h-7 w-14 text-xs px-1.5 text-right tabular-nums';
/** The panel's two-up variant, for the X/Y pair sharing one row. */
const COMPACT_CONTROLS_CLASS = 'flex items-center gap-1.5';
const COMPACT_INPUT_CLASS = 'h-7 w-12 text-xs px-1.5 text-right tabular-nums';

export interface TextAnimationFieldsProps {
    value: TextAnimSpec;
    /**
     * A value from a gesture that emits a stream — the sliders.
     *
     * The split from `onCommit` is about the gesture, not about history: a drag
     * is one edit expressed as fifty values, where a dropdown is one value that
     * is the whole edit. The animation card maps the two onto coalescing and
     * `DISCRETE_EDIT`; the staging form, which has no history, passes the same
     * function twice.
     */
    onChange: (next: TextAnimSpec) => void;
    /** A single discrete act — a dropdown, a toggle, a direction button. */
    onCommit: (next: TextAnimSpec) => void;
    /** `h-9` in the staging form, `h-7` on an animation card. */
    size?: 'staging' | 'card';
}

interface SpecSelectProps<T extends string> {
    label: string;
    value: T;
    options: readonly T[];
    labels: Record<T, string>;
    triggerClass: string;
    onChange: (next: T) => void;
}

/** One of the spec's four enumerations, built from its own list of members. */
function SpecSelect<T extends string>({
    label, value, options, labels, triggerClass, onChange,
}: SpecSelectProps<T>) {
    return (
        <div className="space-y-1">
            <Label className="text-xs">{label}</Label>
            <Select value={value} onValueChange={next => onChange(next as T)}>
                <SelectTrigger className={triggerClass}>
                    <SelectValue />
                </SelectTrigger>
                <SelectContent>
                    {options.map(option => (
                        <SelectItem key={option} value={option}>{labels[option]}</SelectItem>
                    ))}
                </SelectContent>
            </Select>
        </div>
    );
}

/**
 * The whole of a text animation, edited in one place.
 *
 * Shared by the animation card and the staging form because those two were
 * previously two hand-maintained copies of the same dropdown, and a copy drifts.
 * Emits whole specs rather than patches, which matches the wholesale replace
 * `Runtime.updateAnimation` performs and keeps the merge in one place.
 */
export function TextAnimationFields({
    value, onChange, onCommit, size = 'staging',
}: TextAnimationFieldsProps) {
    const triggerClass = size === 'card' ? 'h-7 text-xs w-full' : 'h-9 w-full';

    /**
     * The spec as this component last emitted it.
     *
     * Two writes can land before the parent renders again — typing an eight
     * digit hex into a colour box reports the colour and its opacity as
     * separate calls — and each one sends a whole spec. Building the second
     * from the prop would rebuild it from before the first, so the colour would
     * be overwritten by the opacity that came with it.
     *
     * The prop still wins whenever it changes, so an edit made anywhere else —
     * an undo, another card — is picked up rather than merged onto a stale copy.
     */
    const emitted = useRef(value);
    const seen = useRef(value);
    if (seen.current !== value) {
        seen.current = value;
        emitted.current = value;
    }

    const write = (patch: Partial<TextAnimSpec>, discrete: boolean): void => {
        emitted.current = { ...emitted.current, ...patch };
        (discrete ? onCommit : onChange)(emitted.current);
    };

    const slider = (
        label: string,
        field: SliderField,
        bounds: NumericBounds = PERCENT_FIELD,
        compact = false,
    ) => (
        <NumericSliderField
            label={label}
            value={value[field]}
            onChange={next => write({ [field]: next }, false)}
            {...bounds}
            readoutClassName={READOUT_CLASS}
            controlsClassName={compact ? COMPACT_CONTROLS_CLASS : CONTROLS_CLASS}
            inputClassName={compact ? COMPACT_INPUT_CLASS : INPUT_CLASS}
        />
    );

    // Mix blends the bounce in, so its spring is worth shaping there too.
    const springs = value.kind === 'bounce' || value.kind === 'mix';
    // Direction, offset and position are all travel, and a typewriter is defined
    // by not travelling — so they go together rather than sitting there inert.
    const travels = value.kind !== 'typewriter';

    return (
        <div className="space-y-3">
            {/* What the animation is. Unheaded, because a heading over the two
                controls that name the thing reads as a label on a label. */}
            <div className="grid grid-cols-2 gap-3">
                <SpecSelect
                    label="Mode" value={value.mode} options={TEXT_ANIM_MODES}
                    labels={TEXT_ANIM_MODE_LABELS} triggerClass={triggerClass}
                    onChange={mode => write({ mode }, true)}
                />
                <SpecSelect
                    label="Type" value={value.kind} options={TEXT_ANIM_KINDS}
                    labels={TEXT_ANIM_KIND_LABELS} triggerClass={triggerClass}
                    onChange={kind => write({ kind }, true)}
                />
            </div>

            {/* One idea in three controls: what a unit is, which end they run
                from, and how far apart they are. */}
            <Section title="Sequence">
                <div className="grid grid-cols-2 gap-3">
                    <SpecSelect
                        label="Resolution" value={value.resolution} options={TEXT_ANIM_RESOLUTIONS}
                        labels={TEXT_ANIM_RESOLUTION_LABELS} triggerClass={triggerClass}
                        onChange={resolution => write({ resolution }, true)}
                    />
                    <SpecSelect
                        label="Order" value={value.order} options={TEXT_ANIM_ORDERS}
                        labels={TEXT_ANIM_ORDER_LABELS} triggerClass={triggerClass}
                        onChange={order => write({ order }, true)}
                    />
                </div>
                {slider('Stagger', 'stagger')}
            </Section>

            {/* Direction, offset and position are all travel, and a typewriter is
                defined by not travelling — so the whole section goes rather than
                sitting there inert. */}
            {travels && (
                <Section title="Motion">
                    <DirectionPad
                        value={value.direction}
                        onChange={direction => write({ direction }, true)}
                    />
                    {slider('Offset', 'offset')}
                    {/* Under Offset because it extends it: the two displacements
                        add, so a diagonal entrance is set by combining them. */}
                    <div className="grid grid-cols-2 gap-3">
                        {slider('Position X', 'positionX', POSITION_FIELD, true)}
                        {slider('Position Y', 'positionY', POSITION_FIELD, true)}
                    </div>
                </Section>
            )}

            <Section title="Transform">
                {slider('Scale', 'scale', SCALE_FIELD)}
                {slider('Rotation', 'rotation', ROTATION_FIELD)}
                {/* With the two it shapes. Only where the pose curve carries past
                    its target — `snapping` is monotone by definition, so there is
                    no overshoot to damp. */}
                {value.kind !== 'snapping' && slider('Elasticity', 'elasticity')}
            </Section>

            {springs && (
                <Section title="Spring">
                    {slider('Frequency', 'bounceFrequency', FREQUENCY_FIELD)}
                    {slider('Amplitude', 'bounceAmplitude')}
                    {slider('Decay', 'bounceDecay')}
                </Section>
            )}

            {/* Transition belongs beside what it governs rather than at the top
                of the section: the two are independent, so a shadow can go on
                lifting away long after the colour has landed. */}
            <Section title="Color &amp; Shadow">
                <div className="flex items-center justify-between">
                    <Label className="text-xs">Color</Label>
                    <Switch
                        checked={value.colorEnabled}
                        onCheckedChange={colorEnabled => write({ colorEnabled }, true)}
                    />
                </div>
                {value.colorEnabled && (
                    <div className="space-y-2">
                        <ColorField
                            value={value.color}
                            alpha={value.colorOpacity / PERCENT}
                            onChange={color => write({ color }, false)}
                            onAlphaChange={alpha => write({ colorOpacity: alpha * PERCENT }, false)}
                        />
                        {slider('Transition', 'colorTransition')}
                    </div>
                )}

                <div className="flex items-center justify-between">
                    <Label className="text-xs">Drop Shadow</Label>
                    <Switch
                        checked={value.shadow}
                        onCheckedChange={shadow => write({ shadow }, true)}
                    />
                </div>
                {value.shadow && (
                    <div className="space-y-2">
                        <ColorField
                            value={value.shadowColor}
                            alpha={value.shadowOpacity / PERCENT}
                            onChange={shadowColor => write({ shadowColor }, false)}
                            onAlphaChange={alpha => write({ shadowOpacity: alpha * PERCENT }, false)}
                        />
                        {slider('Blur', 'shadowBlur', BLUR_FIELD)}
                        <div className="grid grid-cols-2 gap-3">
                            {slider('Offset X', 'shadowOffsetX', OFFSET_FIELD, true)}
                            {slider('Offset Y', 'shadowOffsetY', OFFSET_FIELD, true)}
                        </div>
                        {slider('Transition', 'shadowTransition')}
                    </div>
                )}
            </Section>

            {/* Garnish on an animation that is complete without them, so they go
                last — and each intensity is hidden rather than disabled, because
                an inert control in a narrow panel is a row the user has to learn
                to ignore. */}
            <Section title="Effects">
                <div className="flex items-center justify-between">
                    <Label className="text-xs">Fade</Label>
                    <Switch checked={value.fade} onCheckedChange={fade => write({ fade }, true)} />
                </div>
                {value.fade && slider('Fade Intensity', 'fadeIntensity')}

                <div className="flex items-center justify-between">
                    <Label className="text-xs">Motion Blur</Label>
                    <Switch
                        checked={value.motionBlur}
                        onCheckedChange={motionBlur => write({ motionBlur }, true)}
                    />
                </div>
                {value.motionBlur && slider('Motion Blur Intensity', 'motionBlurIntensity')}
            </Section>
        </div>
    );
}
