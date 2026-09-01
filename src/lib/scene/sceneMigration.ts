/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */

/**
 * Bringing a saved scene up to what the runtime now expects.
 *
 * Groups used to be a bare tag: every member carried the same `groupId` string
 * and nothing in the file corresponded to the group itself. They are objects
 * now, so a file written by an older build names parents that do not exist.
 * Left alone those groups would simply vanish — the scene would still look
 * right, and the grouping would be gone from the panel and from the next save.
 *
 * There is no version stamp to branch on, and deliberately so: whether a
 * `groupId` resolves is a fact about the document, checkable directly, whereas
 * a version field would be a second and weaker claim about the same thing. The
 * pass is idempotent by construction, so running it on a current file is a
 * no-op rather than something that has to be guarded against.
 */
import { ASPECT_RATIOS, type AspectRatio } from '../core/constants';
import { hasOwnKey } from '../interaction/ownKey';
import type {
    ObjectProps,
    RuntimeState,
    SceneState,
    SceneObject,
    SerializableAnimation,
    SerializedScene,
} from '@/engine/Types';
import { MAX_GROUP_DEPTH } from '../core/constants';
import { normaliseObjectPathSpec, normalisePathOrientation } from '../animation/objectPathSpec';
import { normaliseTextAnimSpec } from '../text/textAnimSpec';
import { getGroupPivot } from '../spatial/groupBounds';
import { createGroupTransform } from '../spatial/groupTransform';
import { normaliseSceneOrder } from './sceneTree';

type StoredObject = SceneState['objects'][string];

export interface MigrationReport {
    /** Group objects invented for tags that named nothing. */
    synthesisedGroups: number;
    /** Parent references cleared because they formed a cycle or ran too deep. */
    droppedParentRefs: number;
    /** Groups removed because nothing was left inside them. */
    removedEmptyGroups: number;
    /** Animations removed because the object they named was not in the file. */
    droppedAnimations: number;
    /** Objects re-identified because another scene had claimed the same id. */
    renamedObjects: number;
    /** Whether the objects had to be reflowed into a valid paint order. */
    reordered: boolean;
    /** Whether a single-scene document was lifted into a multi-scene one. */
    wrappedLegacyScene: boolean;
    /** Text animations rebuilt from the removed fixed-effect vocabulary. */
    retunedTextAnimations: number;
    /**
     * Scenes naming a canvas size this build has no preset for.
     *
     * Reported rather than corrected: the name is left on the scene so a build
     * that does know it still finds it, and `sceneDimensions` draws the scene at
     * the default stage in the meantime.
     */
    unknownCanvasSizes: number;
}

export interface MigrationResult {
    scene: RuntimeState;
    report: MigrationReport;
}

/**
 * What a scene needs that a legacy document kept in its project settings.
 *
 * Duration and canvas size were project-wide when every project had one scene,
 * so a document written then carries them nowhere else.
 */
export interface SceneDefaults {
    defaultDuration: number;
    aspectRatio: AspectRatio;
}

/** A document written before scenes existed: contents at the root, no `scenes`. */
type LegacyDocument = SceneState & Pick<RuntimeState, 'metadata'>;

/**
 * Whether this document predates multiple scenes.
 *
 * Decided from the document's own shape rather than a version stamp, for the
 * reason given at the top of this file: whether `scenes` is present is a fact
 * that can be checked, where a version field would be a second and weaker claim
 * about the same thing.
 */
function isLegacyDocument(state: RuntimeState | LegacyDocument): state is LegacyDocument {
    return !Array.isArray((state as RuntimeState).scenes);
}

/**
 * Returns a document the current runtime can load, leaving the input untouched.
 *
 * Pure so it can be exercised without a Runtime, a file, or a webview — the
 * alternative homes for this logic all drag one of those in.
 */
export function migrateSceneState(
    state: RuntimeState | LegacyDocument,
    defaults: SceneDefaults,
): MigrationResult {
    // A single-scene document becomes a one-scene document. Its contents are
    // already exactly a scene's contents, so this only supplies the identity and
    // canvas it never had somewhere to record.
    const wrappedLegacyScene = isLegacyDocument(state);
    const document: RuntimeState = wrappedLegacyScene
        ? {
            scenes: [{
                id: LEGACY_SCENE_ID,
                name: 'Scene 1',
                x: 0,
                y: 0,
                duration: defaults.defaultDuration,
                aspectRatio: defaults.aspectRatio,
                // `paths` and `animations` may legitimately be absent: the
                // validator admits a document written before either field
                // existed. `objects` may not — it is refused outright, and
                // every writer this application has ever had emits it, so a
                // default here only hides a document that will never arrive.
                objects: state.objects,
                paths: state.paths ?? {},
                animations: state.animations ?? [],
            }],
            activeSceneId: LEGACY_SCENE_ID,
            metadata: state.metadata,
        }
        : state;

    const report: MigrationReport = {
        synthesisedGroups: 0,
        droppedParentRefs: 0,
        removedEmptyGroups: 0,
        droppedAnimations: 0,
        renamedObjects: 0,
        reordered: false,
        wrappedLegacyScene,
        retunedTextAnimations: 0,
        unknownCanvasSizes: 0,
    };

    // One set for the whole document: an object id has to be unique across it,
    // and each scene was previously migrated in isolation.
    const claimedObjectIds = new Set<string>();
    const scenes = document.scenes.map(scene => {
        const migrated = migrateScene(scene, claimedObjectIds);
        report.synthesisedGroups += migrated.report.synthesisedGroups;
        report.droppedParentRefs += migrated.report.droppedParentRefs;
        report.removedEmptyGroups += migrated.report.removedEmptyGroups;
        report.droppedAnimations += migrated.report.droppedAnimations;
        report.renamedObjects += migrated.report.renamedObjects;
        report.reordered = report.reordered || migrated.report.reordered;
        report.retunedTextAnimations += migrated.report.retunedTextAnimations;
        report.unknownCanvasSizes += migrated.report.unknownCanvasSizes;
        return migrated.scene;
    });

    // The false branch is unreachable from a load: the validator refuses an
    // `activeSceneId` naming no scene and refuses an empty scene list, and the
    // legacy wrap above supplies both sides itself. Kept because this function
    // promises a document the runtime can load and is exported to callers that
    // have not validated — and `Runtime.setState` asks the same question a
    // third time, which is the one the tests actually exercise.
    const activeSceneId = scenes.some(s => s.id === document.activeSceneId)
        ? document.activeSceneId
        : scenes[0]?.id ?? LEGACY_SCENE_ID;

    return { scene: { ...document, scenes, activeSceneId }, report };
}

/** The id given to the one scene a pre-scenes document is wrapped into. */
const LEGACY_SCENE_ID = 'scene_legacy';

/**
 * An object record with no prototype behind it.
 *
 * `JSON.parse` puts a key literally named `__proto__` on the object as an
 * ordinary own property, but copying that key across with `record[id] = value`
 * runs the inherited setter and replaces the record's prototype. Everything
 * that walks the record with `for...in` — `restoreSceneContents` does — then
 * enumerates the planted object's keys as though they were scene objects.
 *
 * With no prototype there is no setter to run, so the key stays what the
 * document said it was: an ordinary entry, ignored by everything that does not
 * find an object under it.
 */
function emptyObjectRecord(): Record<string, StoredObject> {
    return Object.create(null) as Record<string, StoredObject>;
}

/**
 * Gives an object a new id where another scene has already claimed its old one.
 *
 * Uniqueness has to span the document, not the scene — `hasObjectAnywhere` says
 * so and `genId` honours it, but the load path never did: it fills each scene in
 * turn against that scene's own map, so a file naming the same id in two scenes
 * produced two live objects answering to one name. Selection, timeline tracks
 * and the command stack all address an object by bare id, so every reference to
 * it is ambiguous — and the history fix that re-activates a command's own scene
 * makes it worse rather than better, since it now arrives in the right scene
 * and finds the wrong object waiting.
 *
 * Repaired here rather than in the loader, which by then is building scenes one
 * at a time under a mutating active id. This runs once, over the whole
 * document, before anything reaches the runtime.
 *
 * Returns what it renamed, so the animations can follow without this having to
 * know about them.
 */
function renameClashingObjects(
    objects: Record<string, StoredObject>,
    claimed: Set<string>,
): Map<string, string> {
    const renames = new Map<string, string>();

    for (const oldId of Object.keys(objects)) {
        if (!claimed.has(oldId)) {
            claimed.add(oldId);
            continue;
        }

        let newId = `${oldId}_${renames.size + 1}`;
        while (claimed.has(newId) || newId in objects) newId = `${newId}_`;
        claimed.add(newId);
        renames.set(oldId, newId);

        objects[newId] = { ...objects[oldId], id: newId };
        delete objects[oldId];
    }

    // After every rename, so a group renamed later is still followed by the
    // members that named it.
    for (const obj of Object.values(objects)) {
        const parent = obj.props.groupId ? renames.get(obj.props.groupId) : undefined;
        if (!parent) continue;
        obj.props.groupId = parent;
        if (obj.baseProps?.groupId) obj.baseProps.groupId = parent;
    }

    return renames;
}

/**
 * Points the animations of a renamed object at its new id.
 *
 * The array and every animation in it come through by reference when there is
 * nothing to rewrite: the migrator's contract is that what it did not touch is
 * what it was given, and a test pins that.
 */
function retargetAnimations(
    animations: readonly SerializableAnimation[],
    renames: ReadonlyMap<string, string>,
): SerializableAnimation[] {
    if (renames.size === 0) return animations as SerializableAnimation[];

    return animations.map(anim => {
        const objId = renames.get(anim.objId);
        const shapeId = anim.objectPath ? renames.get(anim.objectPath.shapeId) : undefined;
        if (!objId && !shapeId) return anim;

        return {
            ...anim,
            ...(objId ? { objId } : {}),
            ...(shapeId && anim.objectPath
                ? { objectPath: { ...anim.objectPath, shapeId } }
                : {}),
        };
    });
}

/** The group repairs, applied within one scene. */
function migrateScene(scene: SerializedScene, claimed: Set<string>): {
    scene: SerializedScene;
    report: Omit<MigrationReport, 'wrappedLegacyScene'>;
} {
    const objects = emptyObjectRecord();
    for (const [id, obj] of Object.entries(scene.objects)) {
        // `id` from the key, never from the record's own copy of it. The key is
        // what every reader treats as authoritative — `restoreSceneContents`
        // assigns it over whatever the record carried — while `reorder` below
        // indexes by the inner one. A document where the two disagree, or that
        // omits the inner one, put a key holding `undefined` into the scene and
        // threw out of the middle of the load.
        objects[id] = {
            ...obj,
            id,
            props: { ...obj.props },
            baseProps: obj.baseProps ? { ...obj.baseProps } : undefined,
        };
    }

    // Before every repair below, so each of them sees the ids the rest of the
    // document has left this scene to work with.
    const renames = renameClashingObjects(objects, claimed);
    const carried = retargetAnimations(scene.animations ?? [], renames);

    const synthesised = synthesiseMissingGroups(objects);
    const droppedParentRefs = breakBrokenParentChains(objects);
    // After the chain repair, which is itself a way to empty a group.
    const emptyGroups = dropEmptyGroups(objects);
    const ordered = reorder(objects);
    // Whatever the repairs above removed, plus anything the document already
    // named and did not carry. Counted rather than refused: an orphaned
    // animation animates nothing, and rejecting the project over one is the
    // harsher of the two answers to a dangling reference — the parent-chain
    // repair a few lines up has always taken the other.
    const kept = carried.filter(anim => anim.objId in objects);
    const droppedAnimations = carried.length - kept.length;
    const animations = migrateAnimations(kept);

    return {
        scene: { ...scene, objects: ordered.objects, animations: animations.animations },
        report: {
            synthesisedGroups: synthesised,
            removedEmptyGroups: emptyGroups.length,
            renamedObjects: renames.size,
            droppedAnimations,
            droppedParentRefs,
            reordered: ordered.changed,
            retunedTextAnimations: animations.retuned,
            unknownCanvasSizes: hasOwnKey(ASPECT_RATIOS, scene.aspectRatio) ? 0 : 1,
        },
    };
}

/** The fields the removed fixed-effect vocabulary was stored in. */
interface LegacyTextFields {
    textAnimType?: string;
    textReveal?: number;
}

/**
 * Completes whichever sub-animation specs an animation carries.
 *
 * A spec stored before a field existed arrives with that field missing while
 * the type says it is present, and neither renderer guards its reads — so a
 * project saved by an older build would draw NaN geometry, or look an unknown
 * value up in a total record. Completing it at the load funnel rather than at
 * each use closes the same hole for every future field.
 *
 * Only the *object-shaped* specs, and that is the rule for anything added later:
 * a whole sub-spec is completed here, where one funnel covers it, but a bare
 * scalar on the animation itself is guarded where it is read. `motionBlurIntensity`
 * is ranged inside `Runtime.moveSmear` for exactly that reason — this funnel sees
 * a load, and a scalar can also arrive from a paste, an undo or a live edit, none
 * of which come through here.
 */
function normaliseSpecs(anim: SerializableAnimation): SerializableAnimation {
    if (!anim.textAnim && !anim.objectPath) return anim;

    // Orientation used to sit inside the object-path spec, before the other
    // three movement types could use it. A file written then carries it only
    // there, and `normaliseObjectPathSpec` drops it, so it is lifted first.
    const storedOrientation = anim.orientation
        ?? (anim.objectPath as { orientation?: unknown } | undefined)?.orientation;

    return {
        ...anim,
        ...(anim.textAnim ? { textAnim: normaliseTextAnimSpec(anim.textAnim) } : {}),
        ...(anim.objectPath ? { objectPath: normaliseObjectPathSpec(anim.objectPath) } : {}),
        // Absent stays absent, which is what means `global`.
        ...(storedOrientation === undefined
            ? {}
            : { orientation: normalisePathOrientation(storedOrientation) }),
    };
}

/**
 * Rebuilds animations that name the removed text-effect vocabulary.
 *
 * A saved file names one of six fixed effects that no longer exist. Nothing
 * strips unknown keys on load, so left alone such an animation would open as a
 * timeline bar several seconds long that does nothing at all — worse than either
 * removing it or replacing it, because the document still claims it is there.
 * It gets the current default spec instead: the effect it was authored with is
 * gone by request, but the animation itself keeps playing and stays editable.
 *
 * Idempotent by construction, as this file's header requires: the pass is keyed
 * on the absence of a spec and it deletes the fields it read, so a second run
 * finds nothing to do.
 */
function migrateAnimations(stored: readonly SerializableAnimation[]): {
    animations: SerializableAnimation[];
    retuned: number;
} {
    let retuned = 0;

    const animations = stored.map(anim => {
        const legacy = anim as SerializableAnimation & LegacyTextFields;
        const namedEffect = typeof legacy.textAnimType === 'string' ? legacy.textAnimType : undefined;
        if (!namedEffect && legacy.textReveal === undefined) {
            return normaliseSpecs(anim);
        }

        const { textAnimType: _type, textReveal: _reveal, ...rest } = legacy;
        const next: SerializableAnimation = { ...rest, from: { ...rest.from }, to: { ...rest.to } };

        // A pre-`type` file marked a freeze on the text field alone, and the
        // runtime now keys the freeze off `type` — so this is what keeps a video
        // saved by an older build still freezing.
        if (namedEffect === 'videoFreeze') {
            next.type = next.type ?? 'videoFreeze';
        } else if (namedEffect) {
            next.type = 'text';
            if (!next.textAnim) retuned += 1;
            next.textAnim = normaliseTextAnimSpec(next.textAnim);
        }

        // The reveal scalar would otherwise stay a live key in the interpolation
        // loop, driving a property nothing reads any more.
        delete (next.from as LegacyTextFields).textReveal;
        delete (next.to as LegacyTextFields).textReveal;
        return normaliseSpecs(next);
    });

    return { animations, retuned };
}

/** Every `groupId` in the scene that does not resolve to a group object. */
function collectOrphanGroupIds(objects: Record<string, StoredObject>): string[] {
    const orphans: string[] = [];
    for (const obj of Object.values(objects)) {
        const claimed = obj.props.groupId;
        if (!claimed || orphans.includes(claimed)) continue;
        if (objects[claimed]?.type === 'group') continue;
        // A tag naming an object that exists but is not a group cannot be
        // repaired by inventing one — that id is already taken.
        if (!objects[claimed]) orphans.push(claimed);
    }
    return orphans;
}

/**
 * Gives every legacy group tag a real object.
 *
 * The synthesised object reuses the tag itself as its id, which is the whole
 * trick: no member's `groupId` has to be rewritten, the change is a pure
 * insertion, and a second pass finds nothing left to do.
 */
function synthesiseMissingGroups(objects: Record<string, StoredObject>): number {
    const orphans = collectOrphanGroupIds(objects);
    let created = 0;

    orphans.forEach((groupId, index) => {
        const members = Object.values(objects).filter(obj => obj.props.groupId === groupId);
        if (members.length === 0) return;
        created += 1;

        const props: ObjectProps = {
            ...createGroupTransform(getGroupPivot(members.map(asSceneObject), members.map(m => m.id))),
            name: members[0].props.groupName || `Group ${index + 1}`,
            visible: true,
        } as ObjectProps;

        objects[groupId] = {
            id: groupId,
            type: 'group',
            props,
            baseProps: { ...props },
        };
    });

    return created;
}

/** The stored shape is a scene object without the runtime's conveniences. */
function asSceneObject(stored: StoredObject): SceneObject {
    return {
        id: stored.id,
        type: stored.type,
        props: stored.props,
        baseProps: stored.baseProps,
    };
}

/**
 * Removes group objects left holding nothing, and returns their ids.
 *
 * A group with no members draws no pixels, so it has no hit region: nothing can
 * click it, drag it or catch it in a marquee, while it keeps a scene row, a
 * timeline track and its animations. Documents written before the editor
 * stopped producing them still hold one, and so can this migration —
 * `breakBrokenParentChains` above clears a `groupId` without looking at what
 * the group it named is left with.
 *
 * Unlike the editor, which leaves an already-empty group alone rather than
 * putting an unasked-for change into an undo step, load is exactly the moment
 * to take one out: there is no undo step to spoil and no other way to reach it.
 *
 * To a fixed point: a group whose only member was another group empties as soon
 * as that one goes.
 */
function dropEmptyGroups(objects: Record<string, StoredObject>): string[] {
    const removed: string[] = [];

    let found = true;
    while (found) {
        found = false;
        for (const obj of Object.values(objects)) {
            if (obj.type !== 'group') continue;
            if (Object.values(objects).some(other => other.props.groupId === obj.id)) continue;
            delete objects[obj.id];
            removed.push(obj.id);
            found = true;
        }
    }

    return removed;
}

/**
 * Clears parent references that loop or nest past the ceiling.
 *
 * Nothing validates `groupId` on save, so a file can encode `a → b → a`. Every
 * walk in the editor guards against that individually; repairing it once here
 * means the scene the user then edits is actually well formed.
 */
function breakBrokenParentChains(objects: Record<string, StoredObject>): number {
    let dropped = 0;

    for (const obj of Object.values(objects)) {
        const seen = new Set<string>([obj.id]);
        let depth = 0;
        let current = obj.props.groupId;

        while (current && objects[current]) {
            if (seen.has(current) || depth >= MAX_GROUP_DEPTH) {
                obj.props.groupId = undefined;
                if (obj.baseProps) obj.baseProps.groupId = undefined;
                dropped += 1;
                break;
            }
            seen.add(current);
            depth += 1;
            current = objects[current].props.groupId;
        }
    }

    return dropped;
}

/** Reflows the record so each group is followed by its own descendants. */
function reorder(objects: Record<string, StoredObject>): {
    objects: Record<string, StoredObject>;
    changed: boolean;
} {
    const current = Object.keys(objects);
    const wanted = normaliseSceneOrder(Object.values(objects).map(asSceneObject));
    if (current.length === wanted.length && current.every((id, i) => id === wanted[i])) {
        return { objects, changed: false };
    }

    // Key insertion order is what `setState` reads as z-order, so rebuilding the
    // record is how the order is applied.
    const reordered = emptyObjectRecord();
    // Guarded, though `migrateScene` now makes every inner id match its key:
    // writing a key whose value is `undefined` is the failure this is the last
    // line of defence against, and it surfaces as a throw inside the load.
    for (const id of wanted) if (objects[id]) reordered[id] = objects[id];
    for (const id of current) if (!reordered[id]) reordered[id] = objects[id];

    return { objects: reordered, changed: true };
}
