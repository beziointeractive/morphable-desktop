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
import { migrateSceneState } from './sceneMigration';
import { DEFAULT_TEXT_ANIM, normaliseTextAnimSpec } from '../text/textAnimSpec';
import { isIdentityGroupTransform } from '../spatial/groupTransform';
import { validateRuntimeState } from '../project/projectValidation';
import type { ObjectProps, RuntimeState, SceneState, SerializableAnimation, SerializedScene } from '@/engine/Types';
import { DEFAULT_PROJECT_SETTINGS } from '@/types/project';

const stored = (id: string, props: Partial<ObjectProps>, type: SceneState['objects'][string]['type'] = 'box') => ({
    id,
    type,
    props: { x: 0, y: 0, width: 100, height: 100, ...props } as ObjectProps,
    baseProps: { x: 0, y: 0, width: 100, height: 100, ...props } as ObjectProps,
});

function scene(objects: SceneState['objects'][string][]): SceneState {
    return {
        objects: Object.fromEntries(objects.map(obj => [obj.id, obj])),
        paths: {},
        animations: [],
    };
}

/**
 * Migrates a pre-scenes document and returns its single scene.
 *
 * These tests are about the group repairs, which apply within a scene; the
 * wrapping into a one-scene document is asserted on its own further down.
 */
function migrate(input: SceneState) {
    const result = migrateSceneState(input, {
        defaultDuration: DEFAULT_PROJECT_SETTINGS.defaultDuration,
        aspectRatio: DEFAULT_PROJECT_SETTINGS.aspectRatio,
    });
    return { scene: result.scene.scenes[0] as SerializedScene, document: result.scene, report: result.report };
}

/** What an older build wrote: a shared tag naming nothing. */
const legacy = scene([
    stored('a', { x: 0, groupId: 'group_1699', groupName: 'Logo' }),
    stored('b', { x: 200, groupId: 'group_1699', groupName: 'Logo' }),
    stored('loose', { x: 900 }),
]);

describe('migrateSceneState — legacy group tags', () => {
    it('invents one group object per tag', () => {
        const { scene: migrated, report } = migrate(legacy);

        expect(report.synthesisedGroups).toBe(1);
        expect(migrated.objects['group_1699'].type).toBe('group');
    });

    it('reuses the tag as the group id, so no member is rewritten', () => {
        // The whole reason the migration is safe: it only inserts.
        const { scene: migrated } = migrate(legacy);

        expect(migrated.objects['a'].props.groupId).toBe('group_1699');
        expect(migrated.objects['b'].props.groupId).toBe('group_1699');
    });

    it('creates the group as an exact identity, so nothing moves', () => {
        const { scene: migrated } = migrate(legacy);
        expect(isIdentityGroupTransform(migrated.objects['group_1699'].props)).toBe(true);
    });

    it('pivots the group on the centre of its members', () => {
        const { scene: migrated } = migrate(legacy);
        const props = migrated.objects['group_1699'].props;

        expect(props.pivotX).toBe(100);
        expect(props.x).toBe(props.pivotX);
    });

    it('lifts the name the members were carrying', () => {
        const { scene: migrated } = migrate(legacy);
        expect(migrated.objects['group_1699'].props.name).toBe('Logo');
    });

    it('leaves an ungrouped object alone', () => {
        const { scene: migrated } = migrate(legacy);
        expect(migrated.objects['loose'].props.groupId).toBeUndefined();
    });

    it('is idempotent', () => {
        const once = migrate(legacy).scene;
        const twice = migrate(once);

        expect(twice.report.synthesisedGroups).toBe(0);
        expect(twice.scene.objects).toEqual(once.objects);
    });

    it('does not mutate the scene it was given', () => {
        const before = JSON.stringify(legacy);
        migrate(legacy);
        expect(JSON.stringify(legacy)).toBe(before);
    });

    it('produces a scene the validator accepts', () => {
        // The cheapest guarantee that the migrator and the file validator do
        // not drift apart.
        expect(validateRuntimeState(migrate(legacy).scene).valid).toBe(true);
    });
});

describe('migrateSceneState — scenes that need nothing', () => {
    it('leaves a group-free scene untouched', () => {
        const flat = scene([stored('a', {}), stored('b', {})]);
        const { scene: migrated, report } = migrate(flat);

        expect(report.synthesisedGroups).toBe(0);
        expect(migrated.objects).toEqual(flat.objects);
    });

    it('leaves a scene that already has group objects alone', () => {
        const current = scene([
            stored('g', { x: 50, y: 0, pivotX: 50, pivotY: 0 }, 'group'),
            stored('a', { groupId: 'g' }),
        ]);
        expect(migrate(current).report.synthesisedGroups).toBe(0);
    });
});

describe('migrateSceneState — a record the document controls', () => {
    it('takes each object id from its key, not from the record it holds', () => {
        // `restoreSceneContents` assigns the key over the inner id, while
        // `reorder` indexed by the inner one — so a document where the two
        // disagree put a key holding `undefined` into the scene, and the load
        // threw out of its own middle.
        const contradictory = scene([stored('real', {})]);
        (contradictory.objects['real'] as Record<string, unknown>).id = 'other';
        const { scene: migrated } = migrate(contradictory);

        expect(Object.keys(migrated.objects)).toEqual(['real']);
        expect(migrated.objects['real'].id).toBe('real');
        expect(migrated.objects['other']).toBeUndefined();
    });

    it('survives an object whose id is missing entirely', () => {
        const anonymous = scene([stored('a', {})]);
        delete (anonymous.objects['a'] as Record<string, unknown>).id;
        const { scene: migrated } = migrate(anonymous);

        expect(migrated.objects['a'].id).toBe('a');
        expect(Object.values(migrated.objects).every(Boolean)).toBe(true);
    });

    it('does not let an object keyed __proto__ replace the record prototype', () => {
        // `JSON.parse` makes it an ordinary own property, but copying it across
        // with `record[id] = value` runs the inherited setter — after which a
        // `for...in` restore enumerates the planted object as scene content.
        // Built through JSON.parse rather than assigned, because assigning the
        // key is the very thing being guarded against: it would run the setter
        // here and the fixture would never carry an own `__proto__` at all.
        const planted = scene([stored('a', {})]);
        planted.objects = JSON.parse(
            `{"a":${JSON.stringify(planted.objects['a'])},`
            + `"__proto__":{"type":"box","props":{"width":1}}}`,
        ) as SceneState['objects'];
        const { scene: migrated } = migrate(planted);

        // The behaviour that matters: nothing a `for...in` restore walks comes
        // from anywhere but the document's own keys.
        const inherited: string[] = [];
        for (const key in migrated.objects) {
            if (!Object.prototype.hasOwnProperty.call(migrated.objects, key)) inherited.push(key);
        }
        expect(inherited).toEqual([]);
        expect(Object.getPrototypeOf(migrated.objects)).toBeNull();
    });

    it('drops an animation whose object is not in the file, and counts it', () => {
        const orphaned = scene([stored('a', {})]);
        orphaned.animations = [
            { id: 'an1', objId: 'a' } as SerializableAnimation,
            { id: 'an2', objId: 'ghost' } as SerializableAnimation,
        ];
        const { scene: migrated, report } = migrate(orphaned);

        expect(report.droppedAnimations).toBe(1);
        expect(migrated.animations.map(a => a.id)).toEqual(['an1']);
    });
});

describe('migrateSceneState — damaged documents', () => {
    it('breaks a parent cycle', () => {
        // A member apiece so neither group is empty whichever link is broken:
        // an empty group is removed by the load, and the subject here is the
        // cycle repair rather than that.
        const cyclic = scene([
            stored('x', { groupId: 'y' }, 'group'),
            stored('y', { groupId: 'x' }, 'group'),
            stored('a', { groupId: 'x' }),
            stored('b', { groupId: 'y' }),
        ]);
        const { scene: migrated, report } = migrate(cyclic);

        expect(report.droppedParentRefs).toBeGreaterThan(0);
        const parents = ['x', 'y'].map(id => migrated.objects[id].props.groupId);
        expect(parents.filter(Boolean)).toHaveLength(1);
    });

    it('removes a group the document left holding nothing', () => {
        // B-77: unreachable once saved — it draws nothing, so nothing can click
        // it, while it keeps a scene row and a timeline track. Documents written
        // before the editor stopped producing them still carry one.
        const stranded = scene([stored('g', {}, 'group'), stored('a', {})]);
        const { scene: migrated, report } = migrate(stranded);

        expect(report.removedEmptyGroups).toBe(1);
        expect(migrated.objects['g']).toBeUndefined();
        expect(migrated.objects['a']).toBeDefined();
    });

    it('removes a group whose only member was another empty group', () => {
        const nested = scene([
            stored('outer', {}, 'group'),
            stored('inner', { groupId: 'outer' }, 'group'),
        ]);
        const { scene: migrated, report } = migrate(nested);

        expect(report.removedEmptyGroups).toBe(2);
        expect(Object.keys(migrated.objects)).toHaveLength(0);
    });

    it('drops the animations of a group it removes', () => {
        // The loader's validator rejects a document whose animation names an
        // object that is not there, so leaving them behind would turn a
        // repairable file into an unopenable one on the next save.
        const stranded = scene([stored('g', {}, 'group')]);
        stranded.animations = [{ id: 'anim_1', objId: 'g' } as SerializableAnimation];
        const { scene: migrated, report } = migrate(stranded);

        expect(report.removedEmptyGroups).toBe(1);
        expect(migrated.animations).toHaveLength(0);
    });

    it('leaves a tag pointing at a non-group object as it is', () => {
        // That id is already taken, so no group can be invented for it; the
        // hierarchy readers treat it as no parent.
        const confused = scene([stored('a', { groupId: 'b' }), stored('b', {})]);
        const { report } = migrate(confused);

        expect(report.synthesisedGroups).toBe(0);
    });

    it('drops a tag whose members have all gone', () => {
        const empty = scene([stored('a', {})]);
        expect(migrate(empty).report.synthesisedGroups).toBe(0);
    });
});

describe('migrateSceneState — ordering', () => {
    it('reflows an interleaved scene so each group is contiguous', () => {
        const interleaved = scene([
            stored('a', { groupId: 'group_1' }),
            stored('intruder', {}),
            stored('b', { groupId: 'group_1' }),
        ]);
        const { scene: migrated } = migrate(interleaved);

        expect(Object.keys(migrated.objects)).toEqual(['group_1', 'a', 'b', 'intruder']);
    });

    it('keeps the group where its members already painted', () => {
        // Migrating must not change what draws in front of what.
        const behind = scene([
            stored('a', { groupId: 'group_1' }),
            stored('front', {}),
        ]);
        expect(Object.keys(migrate(behind).scene.objects)).toEqual(['group_1', 'a', 'front']);
    });
});

describe('migrateSceneState — documents written before scenes existed', () => {
    it('wraps a root-level scene into a one-scene document', () => {
        const { document, report } = migrate(scene([stored('a', {})]));

        expect(report.wrappedLegacyScene).toBe(true);
        expect(document.scenes).toHaveLength(1);
        expect(document.scenes[0].name).toBe('Scene 1');
        expect(document.activeSceneId).toBe(document.scenes[0].id);
        expect(document.scenes[0].objects['a']).toBeDefined();
    });

    it('gives the scene the duration and canvas the project settings held', () => {
        // A document from before scenes kept both project-wide; there is
        // nowhere else for its one scene to inherit them from.
        const { scene: migrated } = migrate(scene([stored('a', {})]));

        expect(migrated.duration).toBe(DEFAULT_PROJECT_SETTINGS.defaultDuration);
        expect(migrated.aspectRatio).toBe(DEFAULT_PROJECT_SETTINGS.aspectRatio);
        expect(migrated.x).toBe(0);
        expect(migrated.y).toBe(0);
    });

    it('produces a document the validator accepts', () => {
        const { document } = migrate(scene([stored('a', { groupId: 'group_1699' })]));
        expect(validateRuntimeState(document).errors).toEqual([]);
    });

    it('leaves a document that already has scenes alone', () => {
        const { document } = migrate(scene([stored('a', {})]));
        const again = migrateSceneState(document, {
            defaultDuration: DEFAULT_PROJECT_SETTINGS.defaultDuration,
            aspectRatio: DEFAULT_PROJECT_SETTINGS.aspectRatio,
        });

        expect(again.report.wrappedLegacyScene).toBe(false);
        expect(again.scene.scenes).toHaveLength(1);
        expect(again.scene.activeSceneId).toBe(document.activeSceneId);
    });

    it('repairs every scene, not only the active one', () => {
        const legacyDoc = migrate(scene([stored('a', {})])).document;
        // A second scene carrying the same damage the first pass repairs.
        legacyDoc.scenes.push({
            ...legacyDoc.scenes[0],
            id: 'scene_two',
            name: 'Scene 2',
            objects: Object.fromEntries([stored('b', { groupId: 'group_x' })].map(o => [o.id, o])),
        });

        const repaired = migrateSceneState(legacyDoc, {
            defaultDuration: DEFAULT_PROJECT_SETTINGS.defaultDuration,
            aspectRatio: DEFAULT_PROJECT_SETTINGS.aspectRatio,
        });

        expect(repaired.report.synthesisedGroups).toBe(1);
        expect(repaired.scene.scenes[1].objects['group_x'].type).toBe('group');
    });
});

/** An animation as an older build wrote it, naming an effect that no longer exists. */
const legacyTextAnim = (extra: Record<string, unknown> = {}): SerializableAnimation =>
    ({
        id: 'anim_1', objId: 'a', type: 'text', delay: 0, duration: 1000,
        from: { textReveal: 0 }, to: { textReveal: 1 },
        textAnimType: 'slide-up',
        startTime: 0, done: false, paused: true, pauseTime: null, elapsedBeforePause: 0,
        ...extra,
    }) as unknown as SerializableAnimation;

function withAnimations(animations: SerializableAnimation[]): SceneState {
    return { ...scene([stored('a', {}, 'text')]), animations };
}

describe('migrateSceneState — the removed text effects', () => {
    it('gives an animation that named a dead effect a working spec', () => {
        // Nothing strips unknown keys on load, so left alone this animation opens
        // as a timeline bar a second long that does nothing whatsoever.
        const { scene: migrated, report } = migrate(withAnimations([legacyTextAnim()]));

        expect(report.retunedTextAnimations).toBe(1);
        expect(migrated.animations[0].textAnim).toBeDefined();
        expect(migrated.animations[0].type).toBe('text');
    });

    it('drops the dead fields, so a second pass finds nothing to do', () => {
        // Idempotency by construction, as this file's header requires: the pass
        // is keyed on absence and deletes what it read.
        const { scene: migrated } = migrate(withAnimations([legacyTextAnim()]));
        const stored = migrated.animations[0] as unknown as Record<string, unknown>;

        expect(stored.textAnimType).toBeUndefined();
        expect(stored.textReveal).toBeUndefined();

        const again = migrateSceneState({ ...migrated, animations: migrated.animations } as never, {
            defaultDuration: DEFAULT_PROJECT_SETTINGS.defaultDuration,
            aspectRatio: DEFAULT_PROJECT_SETTINGS.aspectRatio,
        });
        expect(again.report.retunedTextAnimations).toBe(0);
    });

    it('clears the reveal progress the saved property bags carried', () => {
        // It would otherwise stay a live key in the interpolation loop, stepping
        // a property nothing reads any more.
        const { scene: migrated } = migrate(withAnimations([legacyTextAnim()]));
        expect(migrated.animations[0].from).toEqual({});
        expect(migrated.animations[0].to).toEqual({});
    });

    it('keeps what an existing spec chose and completes the rest', () => {
        // A spec stored before a field existed arrives without it, while the type
        // says it is a number and the renderer multiplies it — so an older
        // project would draw NaN geometry on every glyph. Completing it on load
        // is not a retune, so the report must not count it as one.
        const current = {
            ...legacyTextAnim(), textAnimType: undefined, from: {}, to: {},
            textAnim: { kind: 'snapping' },
        } as unknown as SerializableAnimation;

        const { scene: migrated, report } = migrate(withAnimations([current]));
        expect(report.retunedTextAnimations).toBe(0);
        expect(migrated.animations[0].textAnim)
            .toEqual(normaliseTextAnimSpec({ kind: 'snapping' }));
        expect(migrated.animations[0].textAnim?.kind).toBe('snapping');
    });

    it('completes a spec that predates a field, on an animation with nothing legacy about it', () => {
        // The path that matters most, and the one nothing used to run: an
        // animation with no legacy vocabulary at all still has to have its spec
        // filled in, or every field added after it was saved reaches the
        // renderer as undefined.
        const stored = {
            ...legacyTextAnim(), textAnimType: undefined, textReveal: undefined,
            from: {}, to: {}, textAnim: { mode: 'out', offset: 70 },
        } as unknown as SerializableAnimation;

        const { scene: migrated } = migrate(withAnimations([stored]));
        const spec = migrated.animations[0].textAnim!;
        expect(spec.mode).toBe('out');
        expect(spec.offset).toBe(70);
        expect(Object.keys(spec).sort()).toEqual(Object.keys(DEFAULT_TEXT_ANIM).sort());
    });

    it('keeps a freeze working when the file marked it only on the text field', () => {
        // A pre-`type` file carried videoFreeze there alone, and the runtime keys
        // the freeze off `type` now — so an unmigrated one silently stops freezing.
        const freeze = legacyTextAnim({
            type: undefined, textAnimType: 'videoFreeze', from: {}, to: { videoFreezeTime: 2 },
        });

        const { scene: migrated, report } = migrate(withAnimations([freeze]));
        expect(migrated.animations[0].type).toBe('videoFreeze');
        expect(migrated.animations[0].textAnim).toBeUndefined();
        expect(report.retunedTextAnimations).toBe(0);
    });

    it('leaves animations that never mentioned text untouched', () => {
        const move = {
            id: 'anim_2', objId: 'a', type: 'move', delay: 0, duration: 500,
            from: { x: 0 }, to: { x: 100 },
        } as unknown as SerializableAnimation;

        const { scene: migrated } = migrate(withAnimations([move]));
        expect(migrated.animations[0]).toBe(move);
    });
});

describe('migrateSceneState — a move that follows another shape', () => {
    /** A plain move animation, with whatever object-path reference is under test. */
    const followingMove = (objectPath: unknown): SerializableAnimation =>
        ({
            id: 'anim_1', objId: 'a', type: 'move', delay: 0, duration: 1000,
            from: {}, to: { x: 100, y: 0 },
            objectPath,
            startTime: 0, done: false, paused: true, pauseTime: null, elapsedBeforePause: 0,
        }) as unknown as SerializableAnimation;

    it('completes a pace stored before those fields existed', () => {
        // Both are multiplied into the traversal with no guard at the far end,
        // so a spec saved by an older build would sample the path at NaN.
        const { scene: migrated } = migrate(withAnimations([
            followingMove({ shapeId: 'obj_9', pathId: 'path_2' }),
        ]));
        expect(migrated.animations[0].objectPath).toEqual({
            shapeId: 'obj_9', pathId: 'path_2', speed: 1, momentum: 0,
        });
    });

    it('lifts an orientation out of a spec that predates the move owning it', () => {
        // Orientation lives on the animation now, where the other three
        // movement types can reach it. A file written before that carries it
        // only inside the spec, and the spec reader drops what it does not own.
        const { scene: migrated } = migrate(withAnimations([
            followingMove({ shapeId: 'obj_9', pathId: 'path_2', orientation: 'local' }),
        ]));
        expect(migrated.animations[0].orientation).toBe('local');
        expect(migrated.animations[0].objectPath).not.toHaveProperty('orientation');
    });

    it('leaves an animation that never asked to turn without an orientation', () => {
        // Absent is what means `global`, so stamping one on would be a change.
        const { scene: migrated } = migrate(withAnimations([
            followingMove({ shapeId: 'obj_9', pathId: 'path_2' }),
        ]));
        expect(migrated.animations[0].orientation).toBeUndefined();
    });

    it('drops a reference that names no shape or no path', () => {
        const { scene: migrated } = migrate(withAnimations([followingMove({ pathId: 'path_2' })]));
        expect(migrated.animations[0].objectPath).toBeUndefined();
    });

    it('changes nothing on a second pass', () => {
        const once = migrate(withAnimations([
            followingMove({ shapeId: 'obj_9', pathId: 'path_2', orientation: 'local' }),
        ])).scene;
        const twice = migrate(once).scene;
        expect(twice.animations[0].objectPath).toEqual(once.animations[0].objectPath);
    });
});

describe('migrateSceneState — a canvas size this build has no preset for', () => {
    /** A one-scene document naming `size` as its canvas. */
    function documentWithCanvas(size: string) {
        return migrateSceneState({
            scenes: [{
                id: 's1',
                name: 'Scene 1',
                x: 0,
                y: 0,
                duration: 5000,
                aspectRatio: size as SerializedScene['aspectRatio'],
                ...scene([stored('a', {})]),
            }],
            activeSceneId: 's1',
        }, {
            defaultDuration: DEFAULT_PROJECT_SETTINGS.defaultDuration,
            aspectRatio: DEFAULT_PROJECT_SETTINGS.aspectRatio,
        });
    }

    it('reports the scene rather than repairing it', () => {
        expect(documentWithCanvas('imax').report.unknownCanvasSizes).toBe(1);
    });

    it('leaves the name on the scene', () => {
        // Corrected here, the preset would be gone from the next save and a
        // build that does know it would find the canvas silently changed.
        // `sceneDimensions` draws it at the default stage in the meantime.
        expect(documentWithCanvas('imax').scene.scenes[0].aspectRatio).toBe('imax');
    });

    it('reports nothing for a canvas this build does know', () => {
        expect(documentWithCanvas('youtube_video').report.unknownCanvasSizes).toBe(0);
    });
});

describe('migrateSceneState — an object id claimed by two scenes', () => {
    /** A two-scene document where both scenes name the same object. */
    function twoScenes(): RuntimeState {
        const first = scene([stored('shared', {}), stored('only_first', {})]);
        const second = scene([stored('shared', {})]);
        return {
            scenes: [
                { ...first, id: 's1', name: 'One', x: 0, y: 0, duration: 1000, aspectRatio: 'youtube_video' },
                { ...second, id: 's2', name: 'Two', x: 0, y: 0, duration: 1000, aspectRatio: 'youtube_video' },
            ],
            activeSceneId: 's1',
        } as unknown as RuntimeState;
    }

    const migrateDoc = (doc: RuntimeState) =>
        migrateSceneState(doc, {
            defaultDuration: DEFAULT_PROJECT_SETTINGS.defaultDuration,
            aspectRatio: DEFAULT_PROJECT_SETTINGS.aspectRatio,
        });

    it('gives the second claimant an id of its own', () => {
        // Uniqueness spans the document — selection, timeline tracks and the
        // command stack all address an object by bare id — but the load path
        // filled each scene against that scene's own map, so two objects
        // answered to one name.
        const { scene: doc, report } = migrateDoc(twoScenes());

        expect(report.renamedObjects).toBe(1);
        expect(Object.keys(doc.scenes[0].objects)).toContain('shared');
        expect(Object.keys(doc.scenes[1].objects)).not.toContain('shared');
        expect(Object.keys(doc.scenes[1].objects)).toHaveLength(1);
    });

    it('leaves a document whose ids are already unique alone', () => {
        const clean = twoScenes();
        clean.scenes[1].objects = scene([stored('only_second', {})]).objects;

        const { report } = migrateDoc(clean);

        expect(report.renamedObjects).toBe(0);
    });

    it('takes the renamed object’s animations with it', () => {
        const doc = twoScenes();
        doc.scenes[1].animations = [
            { id: 'anim_1', objId: 'shared' } as unknown as SerializableAnimation,
        ];

        const { scene: migrated } = migrateDoc(doc);

        const renamedId = Object.keys(migrated.scenes[1].objects)[0];
        expect(renamedId).not.toBe('shared');
        expect(migrated.scenes[1].animations[0].objId).toBe(renamedId);
        // And the first scene's own object is untouched.
        expect(migrated.scenes[0].objects['shared']).toBeDefined();
    });
});
