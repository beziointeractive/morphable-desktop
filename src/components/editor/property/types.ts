/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { ObjectProps } from '@/engine/Types';
import type { CommandOptions } from '@/engine/commands/UpdatePropertyCommand';

export { DISCRETE_EDIT } from '@/engine/commands/UpdatePropertyCommand';

/** Any value a single object property can hold. */
export type ObjectPropValue = ObjectProps[keyof ObjectProps];

/** Writes one property across the selection, recording a single undo entry. */
export type PropertyChangeHandler = (
    key: keyof ObjectProps,
    value: ObjectPropValue,
    options?: CommandOptions,
) => void;

/** Writes several properties as one undo entry, so linked fields stay in step. */
export type PropertyBatchChangeHandler = (
    propsMap: Partial<ObjectProps>,
    options?: CommandOptions,
) => void;

/**
 * What every property section needs: the merged view of the selection and the
 * two writers. `props` is the panel's local mirror — it holds only the values
 * common to the selection, so an absent key means "mixed", not "unset".
 */
export interface PropertySectionProps {
    props: Partial<ObjectProps>;
    handleChange: PropertyChangeHandler;
    handleBatchChange: PropertyBatchChangeHandler;
}

/** A point staged for an unsaved motion animation. */
export interface StagedPoint {
    x: number;
    y: number;
}

/** Which object types the selection covers, resolved once by the panel. */
export interface SelectionTypeInfo {
    primaryType: string;
    allSameType: boolean;
    selectedTypes: string[];
    isTextSelected: boolean;
}
