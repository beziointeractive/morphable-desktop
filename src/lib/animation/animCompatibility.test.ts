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
    ALL_ANIM_TYPES,
    animTypesOfferedTo,
    hasCornerRadius,
    honoursCustomFrom,
    isAnimTypeAvailableTo,
    isAnimTypeCompatible,
    isAnimTypeOfferedTo,
    needsPerspective,
    stagesInitialValue,
} from './animCompatibility';

/**
 * Which animations each kind of object is offered.
 *
 * Pure, and worth pinning: the rules are a run of early returns, so a type
 * listed in one of the blanket arrays silently makes any later rule about it
 * unreachable — which is exactly how colour came to be offered on images.
 */

const PAINTABLE = ['box', 'circle', 'text', 'shape'];
const PICTORIAL = ['image', 'svg', 'video'];

describe('isAnimTypeCompatible', () => {
    it('offers colour only to the things that draw a fill', () => {
        // B-74: `color` was in the blanket list of everything a non-audio
        // object accepts, so the rule below it never ran. Committing one on an
        // image writes a fill that the renderer honours, painting over it.
        for (const type of PAINTABLE) {
            expect(isAnimTypeCompatible('color', type)).toBe(true);
        }
        for (const type of PICTORIAL) {
            expect(isAnimTypeCompatible('color', type)).toBe(false);
        }
    });

    it('still offers the ordinary transforms to everything visible', () => {
        for (const type of [...PAINTABLE, ...PICTORIAL]) {
            expect(isAnimTypeCompatible('scale', type)).toBe(true);
            expect(isAnimTypeCompatible('rotate', type)).toBe(true);
            expect(isAnimTypeCompatible('opacity', type)).toBe(true);
            expect(isAnimTypeCompatible('rotate3d', type)).toBe(true);
        }
    });

    it('keeps the exceptions that were already handled inline', () => {
        expect(isAnimTypeCompatible('stroke', 'svg')).toBe(false);
        expect(isAnimTypeCompatible('stroke', 'box')).toBe(true);
        expect(isAnimTypeCompatible('backdropBlur', 'video')).toBe(false);
        expect(isAnimTypeCompatible('backgroundBlur', 'video')).toBe(false);
    });

    it('leaves the rules that were already reachable alone', () => {
        expect(isAnimTypeCompatible('cornerRadius', 'image')).toBe(true);
        expect(isAnimTypeCompatible('cornerRadius', 'circle')).toBe(false);
        expect(isAnimTypeCompatible('volume', 'video')).toBe(true);
        expect(isAnimTypeCompatible('volume', 'box')).toBe(false);
    });

    it('gives audio nothing but its own volume', () => {
        expect(isAnimTypeCompatible('volume', 'audio')).toBe(true);
        for (const animType of ['color', 'scale', 'opacity', 'move', 'direct', 'rotate3d']) {
            expect(isAnimTypeCompatible(animType, 'audio')).toBe(false);
        }
    });

    it('keeps each compound animation to the one type that has it', () => {
        expect(isAnimTypeCompatible('text', 'text')).toBe(true);
        expect(isAnimTypeCompatible('text', 'box')).toBe(false);
        expect(isAnimTypeCompatible('videoFreeze', 'video')).toBe(true);
        expect(isAnimTypeCompatible('morph', 'shape')).toBe(true);
        expect(isAnimTypeCompatible('morph', 'box')).toBe(false);
    });
});

describe('stagesInitialValue', () => {
    it('offers one for a property animation', () => {
        expect(stagesInitialValue('rotate', 'direct')).toBe(true);
        expect(stagesInitialValue('opacity', 'direct')).toBe(true);
    });

    it('offers one for a direct move, which has fields to type it into', () => {
        expect(stagesInitialValue('move', 'direct')).toBe(true);
    });

    it('refuses one for a move that has no authored start', () => {
        // A waypoints move begins at its first waypoint and a path move begins
        // where the path does. The toggle rendered anyway, with nothing under
        // it, and pressing it committed hasCustomFrom: true — which stops the
        // engine re-deriving that start for the life of the animation, on a
        // card that then hides the control that would turn it back off.
        expect(stagesInitialValue('move', 'waypoints')).toBe(false);
        expect(stagesInitialValue('move', 'bezier')).toBe(false);
        expect(stagesInitialValue('move', 'objectPath')).toBe(false);
    });

    it('refuses one for a type that stages no initial value at all', () => {
        expect(stagesInitialValue('text', 'direct')).toBe(false);
        expect(stagesInitialValue('morph', 'direct')).toBe(false);
        expect(stagesInitialValue('videoFreeze', 'direct')).toBe(false);
    });
});

describe('honoursCustomFrom', () => {
    it('honours the flag on an animation that can hold a start', () => {
        expect(honoursCustomFrom({ hasCustomFrom: true })).toBe(true);
    });

    it('ignores it when it was never set', () => {
        expect(honoursCustomFrom({})).toBe(false);
        expect(honoursCustomFrom({ hasCustomFrom: false })).toBe(false);
    });

    it('ignores it where it describes nothing', () => {
        // Documents carry this, written by a toggle that used to be offered for
        // these forms. Honouring it froze the animation start for good, and no
        // control in the card could clear it.
        expect(honoursCustomFrom({ hasCustomFrom: true, waypoints: [{}, {}] })).toBe(false);
        expect(honoursCustomFrom({ hasCustomFrom: true, bezier: [{}] })).toBe(false);
        expect(honoursCustomFrom({ hasCustomFrom: true, objectPath: { shapeId: 's' } })).toBe(false);
    });

    it('honours it on a move whose waypoint list is empty', () => {
        // An empty list is not a waypoints move; it is a move that has none.
        expect(honoursCustomFrom({ hasCustomFrom: true, waypoints: [] })).toBe(true);
    });
});

describe('isAnimTypeOfferedTo', () => {
    it('offers a type every selected object accepts', () => {
        expect(isAnimTypeOfferedTo('opacity', ['box', 'circle', 'text'])).toBe(true);
    });

    it('refuses a type only some of them accept', () => {
        // The rule was consulted for the primary object alone and the commit
        // then looped over the whole selection with no check: a text object
        // shift-clicked with a box and given a Text Animation left the box with
        // an animation typed text carrying no spec and no target, and Morph
        // with a shape primary wrote paths and pathPoints onto the box for good.
        expect(isAnimTypeOfferedTo('text', ['text', 'box'])).toBe(false);
        expect(isAnimTypeOfferedTo('morph', ['shape', 'box'])).toBe(false);
        expect(isAnimTypeOfferedTo('cornerRadius', ['box', 'circle'])).toBe(false);
    });

    it('offers nothing to no objects at all', () => {
        expect(isAnimTypeOfferedTo('opacity', [])).toBe(false);
    });
});

describe('animTypesOfferedTo', () => {
    it('answers with what a single kind of object accepts', () => {
        const offered = animTypesOfferedTo(ALL_ANIM_TYPES, ['audio']);

        expect(offered).toEqual(['volume']);
    });

    it('answers with nothing where a selection has nothing in common', () => {
        // A real answer, not an edge case: audio accepts only volume and a box
        // accepts no volume, so the two share no animation at all. The panel
        // says so rather than showing an empty picker and a dead button.
        expect(animTypesOfferedTo(ALL_ANIM_TYPES, ['audio', 'box'])).toEqual([]);
    });

    it('narrows as objects of more kinds join the selection', () => {
        const alone = animTypesOfferedTo(ALL_ANIM_TYPES, ['box']);
        const together = animTypesOfferedTo(ALL_ANIM_TYPES, ['box', 'svg']);

        expect(together.length).toBeLessThan(alone.length);
        expect(alone).toEqual(expect.arrayContaining(together));
    });

    it('lists every type the compatibility rule can say yes to', () => {
        // A type missing from the list is one that silently cannot be picked,
        // which is why the list lives beside the rule rather than in the panel.
        for (const type of ['move', 'morph', 'text', 'videoFreeze', 'volume', 'cornerRadius', 'rotate3d']) {
            expect(ALL_ANIM_TYPES).toContain(type);
        }
    });
});

describe('hasCornerRadius', () => {
    it('answers yes for the types drawn as a rectangle', () => {
        for (const type of ['box', 'image', 'svg', 'video']) {
            expect(hasCornerRadius(type)).toBe(true);
        }
    });

    it('answers no for the types with no corners to round', () => {
        // A circle has none, a path shape has its own points, and a text box is
        // laid out rather than drawn as a box.
        for (const type of ['circle', 'shape', 'text', 'audio']) {
            expect(hasCornerRadius(type)).toBe(false);
        }
    });

    it('is the same rule the animation gate uses', () => {
        // It was written out five times — three panels, the engine's spawn and
        // the animation rule — and five copies of a membership list agree right
        // up until someone adds a type.
        for (const type of ['box', 'image', 'svg', 'video', 'circle', 'shape', 'text', 'audio']) {
            expect(isAnimTypeCompatible('cornerRadius', type)).toBe(hasCornerRadius(type));
        }
    });
});

describe('isAnimTypeAvailableTo', () => {
    const obj = (type: string, perspectiveEnabled?: boolean) =>
        ({ type, props: { perspectiveEnabled } });

    it('refuses a 3D turn to an object that is not in 3D', () => {
        // It would stage an animation driving angles and a distance the renderer
        // clamps away, and nothing on screen would say why nothing moved.
        expect(isAnimTypeAvailableTo('rotate3d', [obj('box')])).toBe(false);
        expect(isAnimTypeAvailableTo('rotate3d', [obj('box', false)])).toBe(false);
    });

    it('offers it once the perspective is switched on', () => {
        expect(isAnimTypeAvailableTo('rotate3d', [obj('box', true)])).toBe(true);
    });

    it('needs every object in the selection to be in 3D, not merely one', () => {
        // The animation is committed to the whole selection, so a member that
        // would not draw it is a member the user would watch do nothing.
        expect(isAnimTypeAvailableTo('rotate3d', [obj('box', true), obj('image')])).toBe(false);
        expect(isAnimTypeAvailableTo('rotate3d', [obj('box', true), obj('image', true)])).toBe(true);
    });

    it('refuses an empty selection rather than answering vacuously true', () => {
        expect(isAnimTypeAvailableTo('rotate3d', [])).toBe(false);
    });

    it('still refuses what the type rule refuses, 3D or not', () => {
        expect(isAnimTypeAvailableTo('rotate3d', [obj('audio', true)])).toBe(false);
    });

    it('leaves every other type exactly as the type rule left it', () => {
        for (const type of ['scale', 'rotate', 'opacity', 'move', 'skew']) {
            expect(isAnimTypeAvailableTo(type, [obj('box')])).toBe(true);
            expect(isAnimTypeAvailableTo(type, [obj('box', true)])).toBe(true);
        }
    });
});

describe('needsPerspective', () => {
    it('names the 3D turn and nothing else', () => {
        expect(needsPerspective('rotate3d')).toBe(true);
        for (const type of ['rotate', 'scale', 'skew', 'move', 'direct', undefined]) {
            expect(needsPerspective(type)).toBe(false);
        }
    });
});
