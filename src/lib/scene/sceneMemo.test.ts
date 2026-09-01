import { describe, it, expect } from 'vitest';
import { sameSceneObject, type SceneMemoInput } from './sceneMemo';
import type { SceneObject } from '@/engine/Types';

function makeObject(src: string): SceneObject {
    return { id: 'obj-1', type: 'image', props: { x: 0, y: 0, src } };
}

/** The element props React would retain for a render of `obj` as it stands now. */
function render(obj: SceneObject): SceneMemoInput {
    return { sceneObject: obj, objectProps: obj.props };
}

/** What `Runtime.update` does: replace the props slot on the same instance. */
function runtimeUpdate(obj: SceneObject, changes: Partial<SceneObject['props']>): void {
    obj.props = { ...obj.props, ...changes };
}

describe('sameSceneObject', () => {
    it('reports a change when the runtime replaces props on the same instance', () => {
        const obj = makeObject('old.png');
        const before = render(obj);

        runtimeUpdate(obj, { src: 'new.png' });

        // The regression this guards: comparing prev.sceneObject.props against
        // next.sceneObject.props reads one live slot twice and answers true here,
        // which bails out of the render that would load the new picture.
        expect(sameSceneObject(before, render(obj))).toBe(false);
    });

    it('reports no change when the parent re-renders and nothing was touched', () => {
        const obj = makeObject('same.png');

        expect(sameSceneObject(render(obj), render(obj))).toBe(true);
    });

    it('reports a change when a different object takes the same slot', () => {
        const before = render(makeObject('a.png'));
        const after = render(makeObject('a.png'));

        expect(sameSceneObject(before, after)).toBe(false);
    });

    it('reports a change for an object whose props were rewritten to equal values', () => {
        const obj = makeObject('same.png');
        const before = render(obj);

        // Identity, not deep equality: a rewrite is a change even when every
        // value matches, because the runtime only replaces props it touched.
        runtimeUpdate(obj, { src: 'same.png' });

        expect(sameSceneObject(before, render(obj))).toBe(false);
    });
});
