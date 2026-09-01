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
import { isEditorVisible, isHiddenByEye, isRenderVisible, isVisibleInMode } from './visibility';

describe('isRenderVisible', () => {
    it('is driven by display alone', () => {
        expect(isRenderVisible({})).toBe(true);
        expect(isRenderVisible({ display: true })).toBe(true);
        expect(isRenderVisible({ display: false })).toBe(false);
    });

    it('ignores the scene panel eye, which must not reach the render', () => {
        expect(isRenderVisible({ visible: false })).toBe(true);
        expect(isRenderVisible({ visible: false, display: true })).toBe(true);
    });
});

describe('isEditorVisible', () => {
    it('honours both switches', () => {
        expect(isEditorVisible({})).toBe(true);
        expect(isEditorVisible({ visible: false })).toBe(false);
        expect(isEditorVisible({ display: false })).toBe(false);
        expect(isEditorVisible({ visible: false, display: false })).toBe(false);
    });

    it('stays hidden when display is explicitly on, as the runtime always sets it', () => {
        // The regression this guards: `display` defaults to true on every object, so
        // any check that stopped at `display` re-showed eye-hidden objects.
        expect(isEditorVisible({ visible: false, display: true })).toBe(false);
    });
});

describe('isVisibleInMode', () => {
    it('applies the eye while editing', () => {
        expect(isVisibleInMode({ visible: false, display: true }, 'edit')).toBe(false);
    });

    it('applies the eye in design mode, which authors the same scene', () => {
        expect(isVisibleInMode({ visible: false, display: true }, 'design')).toBe(false);
    });

    it('drops the eye in preview, which stands in for the finished video', () => {
        expect(isVisibleInMode({ visible: false, display: true }, 'preview')).toBe(true);
    });

    it('respects display in every mode', () => {
        expect(isVisibleInMode({ display: false }, 'edit')).toBe(false);
        expect(isVisibleInMode({ display: false }, 'design')).toBe(false);
        expect(isVisibleInMode({ display: false }, 'preview')).toBe(false);
    });
});

describe('isHiddenByEye', () => {
    it('identifies objects the export has to reveal again', () => {
        expect(isHiddenByEye({ visible: false })).toBe(true);
        expect(isHiddenByEye({ visible: false, display: true })).toBe(true);
    });

    it('does not claim objects hidden by display', () => {
        expect(isHiddenByEye({ visible: false, display: false })).toBe(false);
        expect(isHiddenByEye({ display: false })).toBe(false);
        expect(isHiddenByEye({})).toBe(false);
    });
});
