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
import {
    applyOverrides,
    captureOverrides,
    overridePlan,
    restoreOverrides,
    type OverridePlanInput,
} from './stageOverrides';

/** A stand-in for a Konva node: the attribute bag, and nothing else. */
function fakeNode(attrs: Record<string, unknown> = {}) {
    const bag: Record<string, unknown> = { ...attrs };
    return {
        bag,
        getAttr: (attr: string) => bag[attr],
        setAttr: (attr: string, value: unknown) => { bag[attr] = value; return value; },
    };
}

function scene(over: Partial<OverridePlanInput> = {}) {
    const stage = fakeNode({ scaleX: 2.5, scaleY: 2.5, x: -400, y: -120 });
    const layer = fakeNode({ clipX: 0, clipY: 0, clipWidth: 3000, clipHeight: 2000 });
    const sceneContent = fakeNode({ x: 640, y: 360 });
    const backdrop = fakeNode({ fill: '#101010', visible: true });

    const input: OverridePlanInput = {
        stage,
        layer,
        sceneContent,
        backdrop,
        logicalWidth: 1920,
        logicalHeight: 1080,
        backgroundColor: '#ffffff',
        ...over,
    };
    return { stage, layer, sceneContent, backdrop, input };
}

const snapshot = (nodes: { bag: Record<string, unknown> }[]) =>
    nodes.map(node => ({ ...node.bag }));

describe('the round trip', () => {
    it('puts every attribute back exactly as it found it', () => {
        // The whole point: capture, apply and restore read one list, so an
        // attribute the export takes over cannot be one the restore forgets.
        const { stage, layer, sceneContent, backdrop, input } = scene();
        const nodes = [stage, layer, sceneContent, backdrop];
        const before = snapshot(nodes);

        const plan = overridePlan(input);
        const captured = captureOverrides(plan);
        applyOverrides(plan);
        restoreOverrides(captured);

        expect(snapshot(nodes)).toEqual(before);
    });

    it('puts back an attribute that had never been set', () => {
        // Konva answers `undefined` for an attribute nobody has assigned, and a
        // restore that skipped those left the export's own background colour
        // painted on the user's scene for good.
        const backdrop = fakeNode({ visible: true });
        const { input } = scene({ backdrop });

        const plan = overridePlan(input);
        const captured = captureOverrides(plan);
        applyOverrides(plan);
        restoreOverrides(captured);

        expect(backdrop.bag.fill).toBeUndefined();
        expect('fill' in backdrop.bag).toBe(true);
    });

    it('leaves attributes the plan never named alone', () => {
        const stage = fakeNode({ scaleX: 2, scaleY: 2, x: 0, y: 0, opacity: 0.3, listening: false });
        const { input } = scene({ stage });

        const plan = overridePlan(input);
        restoreOverrides(captureOverrides(plan));
        applyOverrides(plan);

        expect(stage.bag.opacity).toBe(0.3);
        expect(stage.bag.listening).toBe(false);
    });
});

describe('holding the export steady while the editor is live', () => {
    it('takes the capture geometry back after something moved it', () => {
        // The window is fully live during an export — the loop yields on its
        // own progress emit — so a wheel-scroll mid-render was baked into the
        // finished file and the export reported success.
        const { stage, input } = scene();
        const plan = overridePlan(input);
        const captured = captureOverrides(plan);

        applyOverrides(plan);
        stage.setAttr('scaleX', 4);
        stage.setAttr('x', 999);
        applyOverrides(plan);

        expect(stage.bag.scaleX).toBe(1);
        expect(stage.bag.x).toBe(0);

        // And the restore still gives back what was there before the export,
        // not what the user did halfway through it.
        restoreOverrides(captured);
        expect(stage.bag.scaleX).toBe(2.5);
        expect(stage.bag.x).toBe(-400);
    });

    it('re-asserts the background every frame, not once', () => {
        // The backdrop used to be set at the start and never again, so changing
        // the project background mid-export silently replaced the colour the
        // export dialog had been given.
        const { backdrop, input } = scene();
        const plan = overridePlan(input);

        applyOverrides(plan);
        backdrop.setAttr('fill', '#ff0000');
        applyOverrides(plan);

        expect(backdrop.bag.fill).toBe('#ffffff');
    });
});

describe('what the plan says', () => {
    it('clips the layer to the frame being captured', () => {
        const { layer, input } = scene();

        applyOverrides(overridePlan(input));

        expect(layer.bag.clipWidth).toBe(1920);
        expect(layer.bag.clipHeight).toBe(1080);
    });

    it('brings the scene back to the origin the frame is taken from', () => {
        const { sceneContent, input } = scene();

        applyOverrides(overridePlan(input));

        expect(sceneContent.bag).toEqual({ x: 0, y: 0 });
    });

    it('hides the backdrop rather than painting it for a transparent export', () => {
        // Painting anything here makes every "transparent" export opaque.
        const { backdrop, input } = scene({ backgroundColor: null });

        applyOverrides(overridePlan(input));

        expect(backdrop.bag.visible).toBe(false);
        expect(backdrop.bag.fill).toBe('#101010');
    });

    it('paints the backdrop rather than hiding it for a coloured export', () => {
        const { backdrop, input } = scene({ backgroundColor: '#00ff00' });

        applyOverrides(overridePlan(input));

        expect(backdrop.bag.fill).toBe('#00ff00');
        expect(backdrop.bag.visible).toBe(true);
    });

    it('names nothing for a node the scene does not have', () => {
        // A scene with no backdrop must not fail the whole export.
        const { input } = scene({ backdrop: null, sceneContent: null });

        const plan = overridePlan(input);

        expect(plan.every(entry => entry.target !== null)).toBe(true);
        expect(() => applyOverrides(plan)).not.toThrow();
        expect(captureOverrides(plan)).toHaveLength(plan.length);
    });
});
