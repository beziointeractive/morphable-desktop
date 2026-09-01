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
import type { ObjectProps, ObjectType } from '@/engine/Types';
import { isExportVisible } from './exportVisibility';

const object = (type: ObjectType, props: Partial<ObjectProps>) => ({ type, props });

describe('isExportVisible', () => {
    it('draws an ordinary object', () => {
        expect(isExportVisible(object('box', {}))).toBe(true);
        expect(isExportVisible(object('box', { display: true }))).toBe(true);
    });

    it('honours the animatable switch', () => {
        // `display` is what a Visibility animation writes, so this is the
        // answer that has to be asked again on every frame.
        expect(isExportVisible(object('box', { display: false }))).toBe(false);
    });

    it('ignores the eye', () => {
        // The eye is an authoring convenience and has no business in a render.
        // Ignored by construction here — it used to be compensated for by a
        // pass that re-showed a cached set of nodes after every seek, which
        // also re-showed an object a Visibility animation had just hidden.
        expect(isExportVisible(object('box', { visible: false }))).toBe(true);
    });

    it('still hides an object the eye and an animation both hide', () => {
        expect(isExportVisible(object('box', { visible: false, display: false }))).toBe(false);
    });

    it('draws no audio track, whatever its flags say', () => {
        // The editor draws a handle to select the track by; a handle is not
        // part of the picture. It is the audio object's own registered node, so
        // the sync manager re-shows it on every update — which is why hiding it
        // once at the start of the export did not keep it hidden.
        expect(isExportVisible(object('audio', {}))).toBe(false);
        expect(isExportVisible(object('audio', { display: true, visible: true }))).toBe(false);
    });
});
