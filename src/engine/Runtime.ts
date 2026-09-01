/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { EventEmitter } from 'events';
import { AnimationType } from './Types';
import type {
  ActiveTextAnimation,
  TextAnimSpec,
  ObjectType,
  ObjectProps,
  SceneObject,
  Animation,
  AnimationConfig,
  PathObject,
  PathType,
  Point,
  BezierPoints,
  PathFunction,
  RuntimeState,
  SceneMeta,
   SerializableAnimation,
   SerializedScene,
   SizeMeasure,
   PositionSnapshot,
   TransformOp,
   AnchorPoint,
} from './Types';
import { APP_VERSION, AspectRatio } from '@/lib/core/constants';
import { bezierPoint, moveHeadingAt, waypointPoint } from '@/lib/animation/pathInterpolation';
import { guideFrames, sampleObjectPath } from '@/lib/animation/objectPathMotion';
import { sanitizeAnimationTiming } from '@/lib/animation/animationTiming';
import { honoursCustomFrom } from '@/lib/animation/animCompatibility';
import { getMediaEnd } from '@/lib/timeline/mediaTiming';
import { getEasingFunction } from '@/lib/easing/easing';
import {
  MOTION_BLUR_EPSILON,
  normaliseMotionBlurIntensity,
  smearVector,
} from '@/lib/animation/motionBlur';
import { interpolateShapePaths, getShapePaths, createDefaultShape } from '@/lib/shape/shape';
import { getAncestorIds, getDescendantIds, isRenderable } from '@/lib/scene/objectHierarchy';
import { hasOwnKey } from '@/lib/interaction/ownKey';
import { anchorRideVector, anchorShift } from '@/lib/spatial/anchorPoint';
import { isPathAnimType } from '@/lib/animation/pathAnimTypes';
import { mixColors } from '@/lib/core/colorFormat';
import { getGroupContentBounds, type Bounds } from '@/lib/spatial/groupBounds';
import { composeGroupMatrix, renormalisePivot } from '@/lib/spatial/groupTransform';
import { sceneLeftovers, serializableAnimation, serializableProps } from '@/lib/scene/sceneSerialize';
import { hasCornerRadius } from '@/lib/animation/animCompatibility';
import { DEFAULT_PERSPECTIVE } from '@/lib/spatial/perspective3d';

/**
 * Property names that move where a group's contents sit.
 *
 * A group's pivot is derived from the box its members occupy, so these are the
 * keys whose change can move that box. Deliberately not `groupId`: adding or
 * removing a member goes through the grouping commands, which set the pivot
 * themselves.
 */
const CONTENTS_GEOMETRY_KEYS = new Set<string>([
  'x', 'y', 'width', 'height', 'size', 'scale', 'scaleX', 'scaleY',
  'rotate', 'skewX', 'skewY', 'pathPoints', 'paths', 'fontSize', 'text',
]);

/**
 * Property names an animation may not drive.
 *
 * `Object.keys` reports own keys, so a document naming `toString` in an
 * animation's `to` bag carries that name all the way into the interpolation
 * below. What lands is an own data property shadowing a method every consumer
 * of the object relies on — after which `String(props)` describes nothing and
 * `props.hasOwnProperty` is a number.
 *
 * A denylist rather than an allowlist of animatable keys, because there is no
 * complete runtime list of those: `color` is animated and is not in the
 * defaults table, and the format deliberately carries keys this build does not
 * recognise rather than dropping them. This refuses exactly the names that are
 * unsafe to write, and nothing else.
 */
const UNWRITABLE_PROP_KEYS: ReadonlySet<string> =
  new Set(Object.getOwnPropertyNames(Object.prototype));

/**
 * The value an animation should read for one property, through the chain that
 * decides it: the animation's own endpoint, then the frame the object is
 * showing, then the animation's captured baseline, then the table above.
 *
 * Own-property reads at every step. All four are plain objects, so a document
 * naming a key like `toString` in its `to` bag resolved through the prototype:
 * `anim.from['toString']` is a function, which is `!== undefined` and so
 * satisfied a step that was written to fall through. `Number` of it is NaN, and
 * what landed on the object was an own property shadowing a method it needs.
 *
 * Undefined when nothing knows the key — including the defaults table, whose
 * deliberate `undefined` entries still count as known, because being present
 * there is what marks a property an animation may own.
 */
function resolveAnimatedValue(
  key: keyof ObjectProps,
  named: Partial<ObjectProps> | undefined,
  context: Partial<ObjectProps>,
  initial: Partial<ObjectProps> | undefined,
): unknown {
  if (named && hasOwnKey(named, key) && named[key] !== undefined) return named[key];
  if (hasOwnKey(context, key) && context[key] !== undefined) return context[key];
  if (initial && hasOwnKey(initial, key) && initial[key] !== undefined) return initial[key];
  return hasOwnKey(ANIMATABLE_PROP_DEFAULTS, key) ? ANIMATABLE_PROP_DEFAULTS[key] ?? 0 : undefined;
}

/**
 * An `undefined` for every key on the frame that the baseline does not name.
 *
 * Read only where nothing animates the object any more. Evaluation never visits
 * such an object again — it seeds only objects that own an animation — so
 * whatever an animation left on the frame would stay there for good, and
 * `props` is what the file is written from.
 *
 * The three explicit clears beside the caller are not made redundant by this:
 * they fire when the *last animation of a kind* goes while others remain, which
 * is a case this one deliberately does not cover.
 */
function orphanedFrameKeys(obj: SceneObject): Partial<ObjectProps> {
  const baseline = obj.baseProps;
  if (!baseline) return {};

  const cleared: Record<string, undefined> = {};
  for (const key of Object.keys(obj.props)) {
    if (!hasOwnKey(baseline, key)) cleared[key] = undefined;
  }
  return cleared as Partial<ObjectProps>;
}

/** The properties each object's animations actually name, in one pass. */
function drivenKeysByObject(
  animations: readonly Animation[],
): Map<string, Set<keyof ObjectProps>> {
  const driven = new Map<string, Set<keyof ObjectProps>>();

  for (const anim of animations) {
    let keys = driven.get(anim.objId);
    if (!keys) {
      keys = new Set<keyof ObjectProps>();
      driven.set(anim.objId, keys);
    }
    for (const key of Object.keys(anim.from ?? {})) keys.add(key as keyof ObjectProps);
    for (const key of Object.keys(anim.to ?? {})) keys.add(key as keyof ObjectProps);
  }

  return driven;
}

/**
 * Where a property goes back to when nothing is driving it this frame.
 *
 * A property an animation releases needs somewhere to return: at a frame where
 * that animation is not eligible, nothing writes the key, and the object keeps
 * the last value the animation gave it. The baseline answers for every property
 * the object declares; this answers for the rest.
 *
 * Only the keys some animation names. Seeding the whole table instead put a
 * `width` on a circle that has only a `size` — and `props` is what the file is
 * written from, so the invented number outlived the animation and overrode the
 * authored size on the next open.
 *
 * A key in neither the table nor the object gets `undefined`, which is the
 * honest answer and not a gap. It used to be skipped, so a driven key that this
 * table has never heard of — `color` is deliberately absent from it — landed on
 * an object that had never declared one and then had nowhere to go: seeking
 * back before the animation left the object holding the last colour it was
 * given, and saved it that way. Naming the key with no value is what lets the
 * spread below clear it, because a key the object *has* authored still wins.
 */
function restingDefaults(keys: ReadonlySet<keyof ObjectProps> | undefined): Partial<ObjectProps> {
  if (!keys) return {};

  const resting = {} as Record<string, unknown>;
  for (const key of keys) {
    if (hasOwnKey(ANIMATABLE_PROP_DEFAULTS, key)) {
      resting[key] = ANIMATABLE_PROP_DEFAULTS[key];
      continue;
    }
    // Named with no value, so the spread clears it — but not where naming it
    // would put an own `toString` on the object shadowing the inherited one
    // with `undefined`. A document can call a property anything, and a key
    // borrowed from the prototype is one this engine already refuses to let
    // reach `props`.
    if (key in Object.prototype) continue;
    resting[key] = undefined;
  }
  return resting as Partial<ObjectProps>;
}

/** Media timings are authored in seconds; the timeline clock runs in milliseconds. */
const MS_PER_SECOND = 1000;

const ANIMATABLE_PROP_DEFAULTS: Partial<ObjectProps> = {
  x: 0,
  y: 0,
  scale: 1,
  rotate: 0,
  opacity: 1,
  width: 100,
  height: 100,
  size: 100,
  fontSize: 16,
  // Present-and-undefined rather than absent: the baseline is spread over these
  // defaults, so a key missing here is a key a finished animation owns forever.
  textAnimations: undefined,
  motionSmear: undefined,
  textAlign: 'center',
  verticalAlign: 'middle',
  autoResize: 'both',
  display: true,
  visible: true,
  skewX: 0,
  skewY: 0,
  // The 3D tilt. Listed for the reason the skews are: a key missing here is a
  // key a finished animation owns forever, so without them an object driven to
  // a tilt would never come back out of it. `perspectiveEnabled` is not listed
  // — it is a switch, not a number to interpolate towards.
  rotateX: 0,
  rotateY: 0,
  perspective: DEFAULT_PERSPECTIVE,
  cornerRadius: 0,
  blur: 0,
  backdropBlur: 0,
  bgBlur: 0,
  backgroundBlur: 0,
  videoFreezeTime: undefined,
  shadow: false,
  shadowColor: '#000000',
  shadowBlur: 5,
  shadowOffsetX: 0,
  shadowOffsetY: 0,
  shadowOpacity: 1,
  colorEnabled: true,
  colorOpacity: 1,
  gradientType: 'solid',
  gradientColor1: '#ffffff',
  gradientColor2: '#000000',
  radialRadius: 0.5,
  stroke: false,
  strokeColor: '#000000',
  strokeWidth: 1,
  strokeOpacity: 1,
  volume: 1,
  muted: false,
};

/**
 * Whether two property values are the same to the renderer.
 *
 * Point-valued properties (the gradient stops) are rebuilt on every evaluation,
 * so reference equality alone would report every object as changed on every
 * frame. Arrays — path data — are treated as always different rather than
 * compared element by element, on the grounds that comparing them costs about
 * as much as reapplying them.
 */
function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) return false;
  const pa = a as Partial<Point>;
  const pb = b as Partial<Point>;
  return pa.x === pb.x && pa.y === pb.y;
}

/**
 * One text animation as the renderer sees it on this frame.
 *
 * Easing travels by name rather than as the resolved function: the renderer has
 * to resample the curve either side of the current instant to derive
 * motion-blur speed, and the payload is written onto a Konva node attribute,
 * which is no place for a closure.
 */
function activeTextAnimation(
  anim: Animation,
  spec: TextAnimSpec,
  progress: number,
): ActiveTextAnimation {
  return {
    animId: anim.id,
    spec,
    progress,
    durationMs: anim.duration,
    easingName: anim.easingName,
    customEasing: anim.customEasing,
  };
}

/**
 * Whether two frames carry the same text animations in the same state.
 *
 * `sameValue` calls every array different, which is right for the path data it
 * was written for and wrong here: the frame list is rebuilt on every evaluation,
 * so without this an object with a text animation would report a change on every
 * frame of the whole timeline — including the stretches before the animation
 * starts and after it ends — and be re-measured and redrawn for nothing.
 *
 * The spec is compared by identity because the engine passes the authored object
 * straight through, so a new one means the user edited it.
 */
function sameTextAnimations(
  a: ActiveTextAnimation[] | undefined,
  b: ActiveTextAnimation[] | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  return a.every((entry, index) => {
    const other = b[index];
    return entry.animId === other.animId
      && entry.progress === other.progress
      && entry.durationMs === other.durationMs
      && entry.easingName === other.easingName
      && entry.customEasing === other.customEasing
      && entry.spec === other.spec;
  });
}

/** Whether applying `patch` would alter `props` at all. */
function changesAnything(props: ObjectProps, patch: Partial<ObjectProps>): boolean {
  for (const key of Object.keys(patch) as (keyof ObjectProps)[]) {
    if (key === 'textAnimations') {
      if (!sameTextAnimations(props.textAnimations, patch.textAnimations)) return true;
      continue;
    }
    if (!sameValue(props[key], patch[key])) return true;
  }
  return false;
}

/**
 * A scene as the runtime holds it: what it is, plus its live contents.
 *
 * The four containers are the same ones the runtime used to own directly, when
 * a project was a single implicit scene.
 */
interface RuntimeScene extends SceneMeta {
  objects: Map<string, SceneObject>;
  animations: Animation[];
  paths: Map<string, PathObject>;
  /**
   * Whatever the stored scene carried that this build has no reader for.
   *
   * Absent on a scene created here, which has nothing to carry. Present on one
   * loaded from a file written by a later release, so that saving the project
   * again does not delete what that release put there — see `sceneLeftovers`.
   */
  carriedOver?: Record<string, unknown>;
}

/** A scene's identity and placement, without its contents. */
function sceneMetaOf(scene: RuntimeScene): SceneMeta {
  const { id, name, x, y, duration, aspectRatio } = scene;
  return { id, name, x, y, duration, aspectRatio };
}

/**
 * A scene in its on-disk form.
 *
 * Object iteration order is the stacking order, so the record is built by
 * walking the map rather than from its keys in some other order.
 */
function serializeScene(scene: RuntimeScene): SerializedScene {
  const objects: SerializedScene['objects'] = {};
  scene.objects.forEach((obj, id) => {
    objects[id] = {
      id,
      type: obj.type,
      props: serializableProps(obj.props),
      baseProps: serializableProps(obj.baseProps || obj.props),
    };
  });

  const paths: SerializedScene['paths'] = {};
  scene.paths.forEach((path, id) => {
    // Functions do not survive a round trip through JSON.
    if (path.type !== 'function') paths[id] = path;
  });

  return {
    // Underneath, so a field this build does understand always wins.
    ...scene.carriedOver,
    ...sceneMetaOf(scene),
    objects,
    paths,
    animations: scene.animations.map(serializableAnimation),
  };
}

/**
 * A stored animation as the engine runs it.
 *
 * The one place a serialized animation becomes a live one, and so the one place
 * its timing is sanitised. It used to be three: `deserializeScene`, the restore
 * inside `setState`, and `restoreAnimation` each spread the stored fields
 * verbatim, so `sanitizeAnimationTiming` guarded only the two authoring paths
 * — `add` and `updateAnimation`. A NaN duration therefore could not be typed in
 * but could be opened, pasted or undone into, and the loop then read its own
 * end time as NaN, compared false, and stopped on the first frame: the whole
 * scene stopped playing because one field in one animation was wrong.
 *
 * Clocks come back reset and paused. The file records where an animation sits
 * on the timeline, not where a playback that is not running had got to.
 */
function runtimeAnimation(stored: SerializableAnimation | Animation): Animation {
  const timing = sanitizeAnimationTiming(stored.delay, stored.duration);
  return {
    ...stored,
    ...timing,
    easing: stored.easingName
      ? getEasingFunction(stored.easingName, stored.customEasing)
      : (t: number) => t,
    done: false,
    paused: true,
  } as Animation;
}

/**
 * Rebuilds a scene's live containers from its on-disk form.
 *
 * Animations come back paused with their clocks reset: the file records where
 * they sit on the timeline, not where a playback that is not running had got to.
 */
function deserializeScene(serialized: SerializedScene): RuntimeScene {
  const objects = new Map<string, SceneObject>();

  for (const [id, stored] of Object.entries(serialized.objects ?? {})) {
    objects.set(id, {
      id,
      type: stored.type,
      props: { ...stored.props },
      // `props` is the frame the playhead happened to be showing when the file
      // was written, so it stands in for the baseline only where a file predates
      // the baseline being recorded at all.
      baseProps: { ...(stored.baseProps ?? stored.props) },
    });
  }

  const paths = new Map<string, PathObject>();
  for (const [id, path] of Object.entries(serialized.paths ?? {})) {
    paths.set(id, path);
  }

  return {
    id: serialized.id,
    name: serialized.name,
    x: serialized.x,
    y: serialized.y,
    duration: serialized.duration,
    aspectRatio: serialized.aspectRatio,
    carriedOver: sceneLeftovers(serialized),
    objects,
    paths,
    animations: (serialized.animations ?? []).map(runtimeAnimation),
  };
}

/** New identities for a scene being copied. */
interface SceneIdentity {
    sceneId: string;
    objectId: () => string;
}

/**
 * The same scene under fresh identifiers.
 *
 * Pure, and over the serialized form rather than the live one, so the copy is
 * built from a value nobody else holds a reference into. Every object is
 * renamed and every reference to it inside the scene is rewritten — a scene
 * refers to its own objects in exactly three ways, and all three are here.
 */
function reidentifyScene(scene: SerializedScene, identity: SceneIdentity): SerializedScene {
  const renames = new Map<string, string>(
    Object.keys(scene.objects ?? {}).map(id => [id, identity.objectId()]),
  );
  const renamed = (id: string | undefined): string | undefined =>
    (id === undefined ? undefined : renames.get(id) ?? id);

  const objects: SerializedScene['objects'] = {};
  for (const [oldId, stored] of Object.entries(scene.objects ?? {})) {
    const newId = renames.get(oldId)!;
    objects[newId] = {
      ...stored,
      id: newId,
      props: { ...stored.props, groupId: renamed(stored.props.groupId) },
      baseProps: stored.baseProps
        ? { ...stored.baseProps, groupId: renamed(stored.baseProps.groupId) }
        : undefined,
    };
  }

  const animations = (scene.animations ?? []).map(anim => ({
    ...anim,
    objId: renames.get(anim.objId) ?? anim.objId,
    ...(anim.objectPath
      ? { objectPath: { ...anim.objectPath, shapeId: renamed(anim.objectPath.shapeId)! } }
      : {}),
  }));

  return { ...scene, id: identity.sceneId, objects, animations };
}

/** Scene defaults, applied to whatever the caller does not specify. */
const DEFAULT_SCENE_DURATION = 10000;
const DEFAULT_SCENE_ASPECT: AspectRatio = 'youtube_video';

class Runtime extends EventEmitter {
  private playStartTime: number = 0;
  private playOffset: number = 0;

  /**
   * Every scene in the document, keyed by id, with `sceneOrder` carrying the
   * order they are presented in.
   *
   * A project holds several scenes, but almost everything the editor does
   * concerns one of them at a time. Rather than thread a scene identifier
   * through some sixty methods and every one of their call sites, the four
   * containers below are accessors onto the active scene, so each method reads
   * and writes exactly what it did when a project had only one scene. Work that
   * genuinely spans the document — identifier generation, evaluation,
   * serialisation — reaches for `scenes` explicitly, and is the exception.
   */
  private scenes: Map<string, RuntimeScene> = new Map();
  private sceneOrder: string[] = [];
  private activeSceneId: string = '';

  /**
   * When the open document was first written, if it came from a file.
   *
   * Null for a document that has never been saved, which is what makes its first
   * save the creation date. Held across saves because the alternative — stamping
   * `created` at write time, as this did — makes it a second copy of `modified`
   * and loses the one date it was there to record.
   */
  private documentCreated: string | null = null;

  private running: boolean;

  /** Monotonic component of generated identifiers. See genId(). */
  private idCounter: number = 0;

  /** The scene every unqualified operation applies to. */
  private get activeScene(): RuntimeScene {
    const scene = this.scenes.get(this.activeSceneId);
    // Unreachable by construction: a runtime is born with one scene, and
    // removeScene refuses to remove the last. Throwing beats returning an empty
    // scene, which would silently discard whatever was being written.
    if (!scene) throw new Error(`Runtime has no active scene (${this.activeSceneId})`);
    return scene;
  }

  private get objects(): Map<string, SceneObject> {
    return this.activeScene.objects;
  }
  private set objects(value: Map<string, SceneObject>) {
    this.activeScene.objects = value;
  }

  private get animations(): Animation[] {
    return this.activeScene.animations;
  }
  private set animations(value: Animation[]) {
    this.activeScene.animations = value;
  }

  private get paths(): Map<string, PathObject> {
    return this.activeScene.paths;
  }
  private set paths(value: Map<string, PathObject>) {
    this.activeScene.paths = value;
  }

  /**
   * When set, evaluation stops folding animations into the scene and every
   * animated object sits at its authored baseline.
   *
   * This is what design mode is made of. It lives on the runtime rather than in
   * the viewport because the baseline has to be what the whole editor sees: the
   * property panel, the transform handles and a drag all read `props`, and a
   * viewport that merely drew something else would let the user edit one scene
   * while looking at another.
   *
   * Deliberately not part of `getState`. It says what the user is looking at,
   * not what the project contains, so it must not travel in a saved file.
   */
  private animationsSuppressed: boolean = false;

  /**
   * How an object's rendered size is measured, for anchored animations.
   *
   * Text sizes itself by laying out a Konva node, which this engine cannot do:
   * it holds no Konva import, and everything here is exercised without a DOM.
   * So the measurement is injected by the layer that has one. Left unset, the
   * fallback reads the object's declared size — the wrong box for auto-sized
   * text, but a bounded and predictable one rather than a crash.
   */
  private measureSize: SizeMeasure | undefined;

  /**
   * How far each object is being held off its authored position by an anchored
   * transform, as of the last evaluation.
   *
   * Needed because an anchor moves the object to keep a pivot still, so a point
   * picked on the canvas is that far from the authored coordinate the animation
   * must be written in. Only the pivot compensation belongs here — the gap
   * between `props` and `baseProps` also contains whatever the animations are
   * currently doing, and subtracting that would cancel the motion itself.
   *
   * Read through `getAnchorCompensation`, never directly: an entry is only as
   * current as the last evaluation, and the accessor is where that is checked.
   */
  private anchorCompensation = new Map<string, Point>();
  /**
   * Depth of the composite edit in progress, and whether it owes a re-evaluation.
   *
   * A move rewrites the baseline and every animation on the object; each of
   * those would re-evaluate the whole document on its own, so they are held
   * until the edit is complete.
   */
  private deferDepth: number = 0;
  private reevaluationPending: boolean = false;
  /**
   * The moment a deferred edit should be evaluated at, when its caller knew one.
   *
   * An edit made from the editor happens at the playhead the user is looking
   * at, which the runtime's own clock does not always agree with — it stops
   * advancing once nothing in the scene depends on time any more. The caller
   * that knows the difference says so, and this carries that answer to the end
   * of the batch.
   */
  private pendingTime: number | undefined;

  constructor(aspectRatio: AspectRatio) {
    super();
    this.running = false;
    // A runtime always has at least one scene, so nothing has to cope with a
    // document that has none.
    this.addScene({ name: 'Scene 1', aspectRatio });
  }

  /** Every scene's identity and placement, in presentation order. */
  public getScenes(): SceneMeta[] {
    return this.sceneOrder.map(id => sceneMetaOf(this.scenes.get(id)!));
  }

  public getScene(id: string): SceneMeta | undefined {
    const scene = this.scenes.get(id);
    return scene ? sceneMetaOf(scene) : undefined;
  }

  public getActiveSceneId(): string {
    return this.activeSceneId;
  }

  public getActiveScene(): SceneMeta {
    return sceneMetaOf(this.activeScene);
  }

  /**
   * Switches which scene unqualified operations apply to.
   *
   * Emits `scene:load` because, to everything downstream, swapping the active
   * scene is indistinguishable from loading a different set of objects — the
   * viewport has to resync from scratch either way.
   */
  public setActiveScene(id: string): void {
    if (!this.scenes.has(id) || id === this.activeSceneId) return;
    this.activeSceneId = id;
    this.emit('scene:load');
  }

  public addScene(init: Partial<Omit<SceneMeta, 'id'>> = {}): SceneMeta {
    const id = this.genSceneId();
    const scene: RuntimeScene = {
      id,
      name: init.name ?? this.nextSceneName(),
      x: init.x ?? 0,
      y: init.y ?? 0,
      duration: init.duration ?? DEFAULT_SCENE_DURATION,
      aspectRatio: init.aspectRatio ?? DEFAULT_SCENE_ASPECT,
      objects: new Map(),
      animations: [],
      paths: new Map(),
    };
    this.scenes.set(id, scene);
    this.sceneOrder.push(id);
    // The first scene added is necessarily the active one; later ones are not,
    // so that adding a scene does not move the user off what they were editing.
    if (!this.activeSceneId) this.activeSceneId = id;
    this.emit('scenes:changed');
    return sceneMetaOf(scene);
  }

  /**
   * The next default name nothing is using.
   *
   * By what is taken rather than by how many there are: counting gave the same
   * name twice as soon as one had been deleted, so adding after removing
   * "Scene 2" from three produced a second "Scene 3" — two identically
   * labelled rows in any list that shows them.
   */
  private nextSceneName(): string {
    const taken = new Set(this.sceneOrder.map(id => this.scenes.get(id)?.name));
    let n = this.sceneOrder.length + 1;
    while (taken.has(`Scene ${n}`)) n += 1;
    return `Scene ${n}`;
  }

  /**
   * Removes a scene and everything in it.
   *
   * Refuses the last scene: a document with no scene has nowhere to put a new
   * object, and every unqualified operation would have nothing to apply to.
   */
  public removeScene(id: string): boolean {
    if (!this.scenes.has(id) || this.sceneOrder.length <= 1) return false;

    const index = this.sceneOrder.indexOf(id);
    this.scenes.delete(id);
    this.sceneOrder.splice(index, 1);

    if (this.activeSceneId === id) {
      // Fall to the neighbour that took its place, or the new last scene.
      this.activeSceneId = this.sceneOrder[Math.min(index, this.sceneOrder.length - 1)];
      this.emit('scene:load');
    }
    this.emit('scenes:changed');
    return true;
  }

  /** Renames, moves, retimes or resizes a scene. */
  public updateScene(id: string, patch: Partial<Omit<SceneMeta, 'id'>>): void {
    const scene = this.scenes.get(id);
    if (!scene) return;
    Object.assign(scene, patch);
    this.emit('scenes:changed');
  }

  /** Restores a removed scene at its former position (undo of a delete). */
  public restoreScene(serialized: SerializedScene, index?: number): boolean {
    // Refuses one already present. A caller undoing a removal the runtime
    // refused would otherwise put the same id into the order a second time,
    // and from then on every list showing scenes would show it twice.
    if (this.scenes.has(serialized.id)) return false;

    const scene = deserializeScene(serialized);
    this.scenes.set(scene.id, scene);
    const at = index === undefined ? this.sceneOrder.length : Math.max(0, Math.min(index, this.sceneOrder.length));
    this.sceneOrder.splice(at, 0, scene.id);
    if (!this.activeSceneId) this.activeSceneId = scene.id;
    this.emit('scenes:changed');
    return true;
  }

  /**
   * Moves a scene to a new position in the document's order.
   *
   * The order is what `getScenes` returns and what the file records, so it is
   * what any scene strip presents — and until this there was no way to change
   * it. Refuses an index outside the list rather than clamping, because a strip
   * that asks for one has miscounted and silently landing the scene somewhere
   * else would hide that.
   */
  public moveScene(id: string, toIndex: number): boolean {
    const from = this.sceneOrder.indexOf(id);
    if (from === -1) return false;
    if (toIndex < 0 || toIndex >= this.sceneOrder.length) return false;
    if (from === toIndex) return false;

    this.sceneOrder.splice(from, 1);
    this.sceneOrder.splice(toIndex, 0, id);
    this.emit('scenes:changed');
    return true;
  }

  /**
   * Copies a scene, its contents and its timing, beside the original.
   *
   * Every object gets a new identifier, and everything that named the old one
   * follows it: the `groupId` of anything nested inside it, the `objId` of its
   * animations, and the `shapeId` of any path an animation follows. Copying the
   * ids across instead would put two live objects under one name in two scenes
   * — the exact corruption the loader's own repair exists to clean up, and
   * which selection, the timeline and the command stack would all then read as
   * one object.
   *
   * Returns the new scene, or undefined when there is nothing to copy.
   */
  public duplicateScene(id: string): SceneMeta | undefined {
    const source = this.scenes.get(id);
    if (!source) return undefined;

    const copy = deserializeScene(reidentifyScene(serializeScene(source), {
      sceneId: this.genSceneId(),
      objectId: () => this.genId(),
    }));
    copy.name = `${source.name} copy`;

    this.scenes.set(copy.id, copy);
    this.sceneOrder.splice(this.sceneOrder.indexOf(id) + 1, 0, copy.id);
    this.emit('scenes:changed');
    return sceneMetaOf(copy);
  }

  /** A scene and its contents, in the form `restoreScene` takes back. */
  public serializeScene(id: string): SerializedScene | undefined {
    const scene = this.scenes.get(id);
    return scene ? serializeScene(scene) : undefined;
  }

  public getSceneIndex(id: string): number {
    return this.sceneOrder.indexOf(id);
  }

  /**
   * Hands out an identifier for an object the caller will build itself.
   *
   * Grouping needs the group's id before the group exists, because its members
   * have to point at it. Routing that through the same generator keeps the
   * collision check in one place.
   */
  public reserveId(): string {
    return this.genId();
  }

  /**
   * A scene-unique object identifier.
   *
   * An earlier implementation returned a four-digit random number, giving nine
   * thousand possible identifiers and no collision check. By the birthday bound
   * that produces a duplicate with better than even odds at around a hundred
   * objects, and a duplicate is not a cosmetic problem: `objects` is keyed by
   * identifier, so a colliding spawn silently replaces the object already
   * holding that key and every animation targeting it retargets to the new one.
   *
   * The counter makes identifiers unique within a session and the random suffix
   * keeps them unique across sessions, which matters because a project loaded
   * from disk brings identifiers this counter never issued. The membership check
   * closes the remaining case, where a restored identifier happens to match a
   * generated one.
   */
  private genId(): string {
    let id: string;
    do {
      this.idCounter += 1;
      const suffix = Math.floor(Math.random() * 46656).toString(36).padStart(3, '0');
      id = `obj_${this.idCounter.toString(36)}${suffix}`;
    } while (this.hasObjectAnywhere(id));
    return id;
  }

  /**
   * Whether any scene in the document already holds this identifier.
   *
   * Uniqueness has to span the document, not the scene: selection, timeline
   * tracks and the command stack all name objects by bare id, so two scenes
   * holding the same id would make those references ambiguous — and an object
   * moved between scenes would collide with its own twin.
   */
  private hasObjectAnywhere(id: string): boolean {
    for (const scene of this.scenes.values()) {
      if (scene.objects.has(id)) return true;
    }
    return false;
  }

  private genSceneId(): string {
    let id: string;
    do {
      this.idCounter += 1;
      const suffix = Math.floor(Math.random() * 46656).toString(36).padStart(3, '0');
      id = `scene_${this.idCounter.toString(36)}${suffix}`;
    } while (this.scenes.has(id));
    return id;
  }

  public spawn(type: ObjectType, opts: Partial<ObjectProps> = {}): SceneObject {
    const id = this.genId();

    const defaultProps: Partial<ObjectProps> = {
      rotate: 0,
      scale: 1,
      opacity: 1,
      skewX: 0,
      skewY: 0,
      ...(hasCornerRadius(type) ? { cornerRadius: 0 } : {}),
      ...(type === 'shape'
        ? {
            pathPoints: opts.pathPoints || createDefaultShape('hexagon', 0, 0, 80),
            closed: opts.closed !== undefined ? opts.closed : true,
            colorEnabled: opts.colorEnabled !== undefined ? opts.colorEnabled : true,
            color: opts.color || '#3b82f6',
            stroke: opts.stroke !== undefined ? opts.stroke : false,
            strokeColor: opts.strokeColor || '#ffffff',
            strokeWidth: opts.strokeWidth !== undefined ? opts.strokeWidth : 1,
          }
        : {}),
    };

    const initialProps = { ...defaultProps, ...opts } as ObjectProps;

    const obj: SceneObject = {
      id,
      type,
      props: { ...initialProps },
      baseProps: { ...initialProps },
    };

    this.objects.set(id, obj);

    this.emit('object:created', obj);
    return obj;
  }

  public update(obj: SceneObject, opts: Partial<ObjectProps>, isAnimationUpdate: boolean = false): void {
    const clonedOpts = { ...opts };
    if (opts.gradientStart) clonedOpts.gradientStart = { ...opts.gradientStart };
    if (opts.gradientEnd) clonedOpts.gradientEnd = { ...opts.gradientEnd };

    obj.props = { ...obj.props, ...clonedOpts };

    if (!isAnimationUpdate) {
      obj.baseProps = { ...obj.baseProps, ...clonedOpts } as ObjectProps;
      this.rewriteEarliestInitialProps(obj, clonedOpts);
      this.recalculateDerivedAnimations(obj.id);
      // Reshaping a guide moves everything riding it, and this path does not
      // otherwise re-evaluate anything.
      if (this.refreshFollowersOf(obj)) this.reevaluate();
    }

    this.emit('object:updated', {
      id: obj.id,
      object: obj,
      changes: obj.props
    });
  }

  /**
   * Keeps the earliest animation's snapshot of the object in step with a change
   * to the object's authored values.
   *
   * Only the earliest, and only for keys it does not pin in its own `from`:
   * everything later chains off a `to` rather than off the baseline.
   */
  private rewriteEarliestInitialProps(obj: SceneObject, patch: Partial<ObjectProps>): void {
    const objAnims = this.animations.filter(a => a.objId === obj.id);
    if (objAnims.length === 0) return;

    const earliest = objAnims.reduce(
      (earliestSoFar, candidate) => candidate.delay < earliestSoFar.delay ? candidate : earliestSoFar,
      objAnims[0],
    );
    if (!earliest || !earliest.initialProps) return;

    const updatedInitial: Partial<ObjectProps> = { ...earliest.initialProps };
    for (const key of Object.keys(patch) as (keyof ObjectProps)[]) {
      if (earliest.from && earliest.from[key] !== undefined) continue;
      (updatedInitial as Record<keyof ObjectProps, unknown>)[key] = patch[key];
    }
    earliest.initialProps = updatedInitial;
  }

  /**
   * Applies an edit the user made against the document rather than against the
   * frame on screen.
   *
   * `update` writes `props` and `baseProps` together, which is right only while
   * the two agree — that is, while nothing is animating the object. Writing a
   * baseline through it at any other moment puts the authored value on screen,
   * desynchronising the canvas from the evaluated frame until the next seek.
   * This writes the document and lets evaluation decide the frame, which is the
   * order the rest of the editor already relies on.
   *
   * The branch matters: evaluation only visits objects that own an animation,
   * so re-seeking alone would leave an unanimated object changed in the
   * document and unchanged on screen — which is most objects, most of the time.
   */
  public updateAuthored(obj: SceneObject, patch: Partial<ObjectProps>, atTime?: number): void {
    obj.baseProps = { ...obj.baseProps, ...patch } as ObjectProps;
    this.recentreAncestorPivots(obj.id, patch);
    this.rewriteEarliestInitialProps(obj, patch);
    this.recalculateDerivedAnimations(obj.id);
    const followed = this.refreshFollowersOf(obj);

    if (this.getObjectAnimations(obj.id).length === 0) {
      // Nothing will evaluate this object, so the frame is the document and has
      // to be written here. Never deferred: evaluation is what deferral batches,
      // and this is a single local write that costs nothing. Marked as an
      // animation update so the baseline just written is not rewritten.
      //
      // The whole baseline rather than the patch, because a gesture writes to
      // the frame as it goes — a transform banks the node's scale into concrete
      // dimensions and resets it there — and patching only what this edit
      // changed would leave those working values behind. They would then
      // disagree with the document permanently, since nothing re-evaluates an
      // object that owns no animation.
      this.update(obj, obj.baseProps as ObjectProps, true);
      // Unless something rides this shape: those movers are other objects, and
      // nothing else would revisit them.
      if (!followed) return;
    }

    this.reevaluate(atTime);
  }

  /**
   * Puts every group above an object back on the middle of what it holds.
   *
   * A group's pivot is set once, when the group is made, to the centre of its
   * members — and until now nothing ever set it again. Everything the user can
   * see is derived live from the contents: the transform box from the Konva
   * children, the anchor marker from the same bounds this reads. But
   * `composeGroupMatrix` rotates and scales about the *stored* pivot, so the
   * moment a member moved, the centre on screen and the centre it turned about
   * parted company — move one square 50px inside a group and it rotates about a
   * point 25px from where the marker says it will.
   *
   * `renormalisePivot` moves the group's position by the same transform, so
   * nothing shifts on screen: this is a change of reference point, not of
   * placement. Its own comment named this defect and it had never been called.
   *
   * Undo needs no special handling, and that is the point of deriving rather
   * than recording: an undo puts the members back through this same funnel, and
   * the pivot is recomputed from what is there afterwards.
   *
   * Only for a patch that changes where the contents *are*. Moving the group
   * itself must not recentre anything — its members do not move in its own
   * frame — and neither must a colour or a name.
   */
  private recentreAncestorPivots(objId: string, patch: Partial<ObjectProps>): void {
    // Re-entrant by construction: recentring writes the group's own baseline
    // through `updateAuthored`, which arrives back here. The walk below already
    // visits every level, so the nested call has nothing left to do.
    if (this.recentringPivots) return;
    if (!Object.keys(patch).some(key => CONTENTS_GEOMETRY_KEYS.has(key))) return;

    const objects = Array.from(this.activeScene.objects.values());
    // Innermost first: an inner group's new position is what moves the outer
    // group's contents, so the outer one has to be measured after it.
    const ancestors = getAncestorIds(objects, objId).slice().reverse();
    if (ancestors.length === 0) return;

    this.recentringPivots = true;
    try {
      for (const groupId of ancestors) {
        this.recentrePivot(groupId);
      }
    } finally {
      this.recentringPivots = false;
    }
  }

  /** Guards the write in `recentreAncestorPivots` against re-entering itself. */
  private recentringPivots = false;

  private recentrePivot(groupId: string): void {
    const group = this.getObject(groupId);
    if (!group || group.type !== 'group') return;

    const objects = Array.from(this.activeScene.objects.values());
    // A group holding nothing that draws has no centre to find, and the empty
    // box `getGroupContentBounds` returns for it is the origin — which would
    // drag the pivot to (0, 0) and the group with it.
    const holdsSomething = getDescendantIds(objects, groupId)
      .some(id => { const child = this.getObject(id); return !!child && isRenderable(child); });
    if (!holdsSomething) return;

    const box = getGroupContentBounds(objects, groupId, this.measureSize ?? undefined);
    const centre = { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 };
    if (!Number.isFinite(centre.x) || !Number.isFinite(centre.y)) return;

    const props = (group.baseProps ?? group.props) as ObjectProps;
    if (centre.x === props.pivotX && centre.y === props.pivotY) return;

    const placed = renormalisePivot(composeGroupMatrix(props), centre);
    this.updateAuthored(group, {
      pivotX: centre.x,
      pivotY: centre.y,
      x: placed.x,
      y: placed.y,
    });
  }

  /** Re-evaluates now, or once the composite edit in flight has finished. */
  private reevaluate(atTime?: number): void {
    if (this.deferDepth > 0) {
      this.reevaluationPending = true;
      if (atTime !== undefined) this.pendingTime = atTime;
      return;
    }
    this.seekAll(atTime ?? this.getCurrentTime());
  }

  /**
   * Brings the animations that follow this shape back into step with it.
   *
   * A followed path is read live on every frame, but the target position an
   * object-path move stores is a snapshot, kept only so whatever is chained
   * after it knows where the object was left. Move or reshape the guide and
   * that snapshot is the one thing that does not follow — and everything
   * downstream inherits the gap: the next animation's derived start, the point
   * the path editor draws its arrow from, the arrow the history layer draws.
   *
   * Returns whether anything follows this shape at all, which is also the
   * signal that the frame needs re-evaluating. The objects that move are other
   * objects, and neither write path visits them on its own.
   */
  private refreshFollowersOf(shape: SceneObject): boolean {
    if (shape.type !== 'shape') return false;

    const movers = new Set<string>();
    for (const anim of this.animations) {
      if (anim.objectPath?.shapeId === shape.id) movers.add(anim.objId);
    }

    for (const objId of movers) this.recalculateDerivedAnimations(objId);
    return movers.size > 0;
  }

  /**
   * Rewrites where a followed path leaves the object.
   *
   * Derived rather than authored: the journey is read live from the guide on
   * every frame, and this is only the record of where it ended, kept so
   * whatever is chained after it knows what it inherits.
   *
   * Position alone. The heading a `local` move finishes on is chained through
   * the running state instead of being written here, because the other movement
   * types can be oriented too and their `to.rotate` is the user's — a compound
   * move authors one — so nothing may overwrite it.
   */
  private syncFollowedTarget(anim: Animation): Animation {
    if (!anim.objectPath) return anim;

    const guide = this.objects.get(anim.objectPath.shapeId);
    const end = sampleObjectPath(anim.objectPath, guide, 1, guideFrames(
      Array.from(this.objects.values()), anim.objectPath.shapeId, anim.objId,
    ));
    if (!end) return anim;
    // Returned as-is when it already agrees, so the animation card — memoised
    // on this reference — is not re-rendered by every unrelated edit.
    if (anim.to.x === end.x && anim.to.y === end.y) return anim;

    return { ...anim, to: { ...anim.to, x: end.x, y: end.y } };
  }

  /**
   * Which way this move is travelling at `t`, in degrees, or null if it has no
   * direction at that instant.
   *
   * Every movement type describes a path, so every one of them can be asked;
   * the branches mirror the position branches in `calculateAnimationProps` so
   * the heading can never describe a different journey than the object takes.
   */
  private moveHeading(
    anim: Animation,
    t: number,
    context: Partial<ObjectProps>,
    scene: RuntimeScene,
  ): number | null {
    if (anim.objectPath) {
      const guide = scene.objects.get(anim.objectPath.shapeId);
      const frame = sampleObjectPath(anim.objectPath, guide, t, guideFrames(
        Array.from(scene.objects.values()), anim.objectPath.shapeId, anim.objId,
      ));
      return frame ? frame.heading : null;
    }
    // A direct move has no path object of its own: its journey is the straight
    // line the generic interpolation walks between these two.
    const startX = anim.from?.x ?? context.x ?? 0;
    const startY = anim.from?.y ?? context.y ?? 0;
    return moveHeadingAt({
      from: { x: startX, y: startY },
      to: { x: anim.to?.x ?? startX, y: anim.to?.y ?? startY },
      waypoints: anim.waypoints,
      bezier: anim.bezier,
    }, t);
  }

  /**
   * The angle the object was drawn at, which is what a heading is measured from.
   *
   * Deliberately not the angle the object happens to carry into this animation.
   * That would fold in the heading of whatever oriented move came before, so a
   * chain of them would stack rather than each facing its own direction: turn
   * down, then travel right, and the object would still be pointing down.
   */
  private drawnRotation(objId: string, scene: RuntimeScene): number {
    const obj = scene.objects.get(objId);
    return (obj?.baseProps ?? obj?.props)?.rotate ?? 0;
  }

  /** The angle a `local` move leaves the object at, or null if it does not turn it. */
  private orientedEndRotation(
    anim: Animation,
    context: Partial<ObjectProps>,
    scene: RuntimeScene,
  ): number | null {
    if (anim.orientation !== 'local') return null;
    const heading = this.moveHeading(anim, 1, context, scene);
    return heading === null ? null : this.drawnRotation(anim.objId, scene) + heading;
  }

  /**
   * Everything that decides where one object sits, captured exactly.
   *
   * Undo restores these values rather than translating back by the same
   * distance: `(x + d) - d` is not reliably `x` in binary floating point, and a
   * position that drifts a fraction on every undo is the kind of fault that
   * only surfaces after an hour of editing.
   */
  public snapshotPosition(objId: string, keys: (keyof ObjectProps)[] = ['x', 'y']): PositionSnapshot | null {
    const obj = this.getObject(objId);
    if (!obj) return null;
    const baseline = obj.baseProps ?? obj.props;
    const pick = (bag: Partial<ObjectProps> | undefined): Partial<ObjectProps> | undefined => {
      if (!bag) return undefined;
      const out: Partial<ObjectProps> = {};
      for (const key of keys) {
        if (bag[key] !== undefined) (out as Record<string, unknown>)[key] = bag[key];
      }
      return out;
    };

    /**
     * The baseline's share, recording an absent property as an explicit
     * `undefined` rather than leaving it out.
     *
     * A resize resolves dimensions the object never carried: a box authored
     * with `size` alone gains a concrete `width` and `height`, because that is
     * the only way a side handle has to say what it did. Undo has to be able to
     * take those back. Omitting the key would restore `size` and leave the
     * resolved `width` standing — and `width` wins over `size` everywhere an
     * object is measured, so the undone box would keep the size it was dragged
     * to. Animation targets are picked the other way, above: a target names the
     * properties it drives, and writing `undefined` into one would claim it
     * drives a property it says nothing about.
     */
    const pickBaseline = (bag: Partial<ObjectProps>): Partial<ObjectProps> => {
      const out: Partial<ObjectProps> = {};
      for (const key of keys) (out as Record<string, unknown>)[key] = bag[key];
      return out;
    };

    const positional = keys.includes('x') || keys.includes('y');

    return {
      objId,
      props: pickBaseline(baseline),
      animations: this.getObjectAnimations(objId).map(anim => ({
        id: anim.id,
        to: pick(anim.to),
        from: anim.hasCustomFrom ? pick(anim.from) : undefined,
        waypoints: positional ? anim.waypoints?.map(point => ({ ...point })) : undefined,
        bezier: positional ? anim.bezier?.map(point => ({ ...point })) as BezierPoints | undefined : undefined,
      })),
    };
  }

  /**
   * Moves an object and the whole of its motion by the same displacement.
   *
   * Translating the animation's targets alongside the baseline is what lets an
   * object follow the pointer at any playhead: every term evaluation adds is
   * shifted by the same amount, so the rendered position moves by exactly the
   * distance dragged rather than by whatever fraction of it the animation had
   * left to apply.
   *
   * Returns what it overwrote, for an exact reversal.
   */
  public translateObject(objId: string, dx: number, dy: number, atTime?: number): PositionSnapshot | null {
    return this.transformObject(objId, [
      { key: 'x', delta: dx },
      { key: 'y', delta: dy },
    ], atTime);
  }

  /**
   * Applies a canvas gesture to an object and to the animations that drive it.
   *
   * The change is carried through to every animation target naming the same
   * property, which is what lets an object follow the pointer at any playhead:
   * a target left behind would decide the property on its own the moment the
   * playhead reached it, and the gesture would spring back.
   *
   * Each property is treated once and independently. Applying a size ratio to
   * an object's width *and* to an animation that scales it would square the
   * change — but `scale` and `width` are different properties, and an animation
   * naming one is untouched by a gesture that changed the other.
   */
  public transformObject(objId: string, ops: TransformOp[], atTime?: number): PositionSnapshot | null {
    const obj = this.getObject(objId);
    if (!obj) return null;

    // Finiteness as well as significance: NaN satisfies both `!== undefined` and
    // `!== 0`, so a gesture that produced one — a ratio taken against a
    // zero-width box, a pointer event that arrived before layout — counted as a
    // real change. `updateAuthored` then committed it to `baseProps`, which is
    // what the file is written from, and nothing removes it afterwards.
    const effective = ops.filter(op =>
      (op.delta !== undefined && Number.isFinite(op.delta) && op.delta !== 0) ||
      (op.factor !== undefined && Number.isFinite(op.factor) && op.factor !== 1)
    );
    if (effective.length === 0) return null;

    const keys = effective.map(op => op.key);
    const before = this.snapshotPosition(objId, keys);
    if (!before) return null;

    const apply = (value: number, op: TransformOp): number =>
      op.factor !== undefined ? value * op.factor : value + (op.delta ?? 0);

    /** The same change applied to whichever of these keys a bag actually names. */
    const changed = (bag: Partial<ObjectProps> | undefined): Partial<ObjectProps> | null => {
      if (!bag) return null;
      let touched = false;
      const out: Partial<ObjectProps> = { ...bag };
      for (const op of effective) {
        const current = bag[op.key];
        // Only keys already present: a target naming x alone must not acquire a
        // y, which would pin an axis the animation deliberately left free.
        if (typeof current !== 'number') continue;
        (out as Record<string, unknown>)[op.key] = apply(current, op);
        touched = true;
      }
      return touched ? out : null;
    };

    const dx = effective.find(op => op.key === 'x')?.delta ?? 0;
    const dy = effective.find(op => op.key === 'y')?.delta ?? 0;
    const moves = dx !== 0 || dy !== 0;

    this.beginDeferredEvaluation();
    try {
      for (const anim of this.getObjectAnimations(objId)) {
        // A shared or programmatic path cannot be rewritten — the first is
        // referenced by other animations, the second is a function, and the
        // third belongs to a different object entirely. The object still moves;
        // it simply will not track the pointer across the span that path drives
        // it.
        if (moves && (anim.pathRef || anim.path || anim.objectPath)) {
          console.warn('[Runtime] Animation drives position through a path that cannot be moved:', anim.id);
          continue;
        }

        const updates: Partial<Animation> = {};
        const to = changed(anim.to);
        if (to) updates.to = to;
        // A derived `from` is rebuilt from the baseline on every write, so
        // changing it here would only freeze a derived value into place.
        if (anim.hasCustomFrom) {
          const from = changed(anim.from);
          if (from) updates.from = from;
        }
        if (moves && anim.waypoints) {
          updates.waypoints = anim.waypoints.map(point => ({ x: point.x + dx, y: point.y + dy }));
        }
        if (moves && anim.bezier) {
          updates.bezier = anim.bezier.map(point => ({ x: point.x + dx, y: point.y + dy })) as BezierPoints;
        }

        if (Object.keys(updates).length > 0) this.updateAnimation(anim.id, updates);
      }

      const baseline = obj.baseProps ?? obj.props;
      const patch: Partial<ObjectProps> = {};
      for (const op of effective) {
        const from = this.baselineValue(obj, baseline, op);
        if (from === null) continue;
        (patch as Record<string, unknown>)[op.key] = apply(from, op);
      }
      this.updateAuthored(obj, patch, atTime);
    } finally {
      this.endDeferredEvaluation();
    }

    return before;
  }

  /**
   * The value an operation should be applied to, when the object may not carry
   * that property yet.
   *
   * A ratio needs a real number to multiply. An object spawned with only a
   * `size` has no `width` at all, and treating that absence as the neutral 1
   * would resize it to a pixel and a half — so a missing dimension is resolved
   * the same way everything that draws the object resolves it, through the
   * declared size.
   *
   * `size` is the one ratio with nowhere to start from, and its operation is
   * dropped rather than invented. It is only the single-number spelling of
   * width and height, so an object that does not carry one has no size to
   * scale — and the `width` and `height` the same gesture carries already say
   * what it did. Multiplying the neutral 1 instead wrote a `size` equal to the
   * gesture's own ratio onto objects that never had one, and nothing took it
   * back. Everything else a ratio can name — the scale factors, opacity — has 1
   * as its genuine resting value, and a displacement has 0 as its own.
   */
  private baselineValue(obj: SceneObject, baseline: Partial<ObjectProps>, op: TransformOp): number | null {
    const current = baseline[op.key];
    if (typeof current === 'number') return current;

    if (op.factor === undefined) return 0;

    if (op.key === 'width' || op.key === 'height') {
      const measured = this.measureSize
        ? this.measureSize(obj.type, baseline)
        : {
          width: baseline.width ?? baseline.size ?? 100,
          height: baseline.height ?? baseline.size ?? 100,
        };
      return op.key === 'width' ? measured.width : measured.height;
    }

    return op.key === 'size' ? null : 1;
  }

  /** Puts a position back exactly as `snapshotPosition` found it. */
  public restorePosition(snapshot: PositionSnapshot, atTime?: number): void {
    const obj = this.getObject(snapshot.objId);
    if (!obj) return;

    this.beginDeferredEvaluation();
    try {
      for (const stored of snapshot.animations) {
        const anim = this.getAllAnimations().find(a => a.id === stored.id);
        if (!anim) continue;

        const updates: Partial<Animation> = {};
        if (stored.to && Object.keys(stored.to).length > 0) updates.to = { ...anim.to, ...stored.to };
        if (stored.from && Object.keys(stored.from).length > 0) updates.from = { ...anim.from, ...stored.from };
        if (stored.waypoints) updates.waypoints = stored.waypoints.map(point => ({ ...point }));
        if (stored.bezier) updates.bezier = stored.bezier.map(point => ({ ...point })) as BezierPoints;

        if (Object.keys(updates).length > 0) this.updateAnimation(stored.id, updates);
      }

      this.updateAuthored(obj, { ...snapshot.props }, atTime);
    } finally {
      this.endDeferredEvaluation();
    }
  }

  /**
   * Runs a composite edit as one, re-evaluating once at the end.
   *
   * Public because a command can be composite too: a multi-selection property
   * edit calls `updateAuthored` per object, and each of those re-evaluates
   * every scene on its own — so dragging one slider over eight objects paid for
   * eight full document evaluations per input event.
   *
   * The callback is run inside a `finally`, so a throwing edit still lets the
   * depth back down rather than leaving the engine permanently deferred.
   */
  public asOneEdit(edit: () => void): void {
    this.beginDeferredEvaluation();
    try {
      edit();
    } finally {
      this.endDeferredEvaluation();
    }
  }

  /**
   * Holds off re-evaluation until a composite edit has finished.
   *
   * A move touches the baseline and every animation on the object, and each of
   * those would otherwise re-evaluate the whole document on its own.
   */
  private beginDeferredEvaluation(): void {
    this.deferDepth += 1;
  }

  private endDeferredEvaluation(): void {
    this.deferDepth = Math.max(0, this.deferDepth - 1);
    if (this.deferDepth === 0 && this.reevaluationPending) {
      this.reevaluationPending = false;
      const time = this.pendingTime ?? this.getCurrentTime();
      this.pendingTime = undefined;
      this.seekAll(time);
    }
  }

  /**
   * Removes an object and everything nested inside it.
   *
   * The cascade belongs here rather than in the command layer because this is
   * the only place animations are pruned: a child left behind would keep a
   * `groupId` naming an object that no longer exists, and nothing validates
   * that on save, so the dangling reference would be written to the file.
   */
  public remove(obj: SceneObject): void {
    const doomed = [obj.id, ...getDescendantIds(this.getAllObjects(), obj.id)];
    const removed = new Set(doomed);

    for (const id of doomed) this.detach(id);
    this.animations = this.animations.filter((a) => !removed.has(a.objId));
    for (const id of doomed) this.emit('object:removed', { id });
  }

  /** Takes one object out of the scene, leaving its animations alone. */
  private detach(id: string): void {
    const obj = this.objects.get(id);
    if (!obj) return;

    this.objects.delete(id);
  }

  public getObject(id: string): SceneObject | undefined {
    return this.objects.get(id);
  }

  public getAllObjects(): SceneObject[] {
    return Array.from(this.objects.values());
  }

  public getAllAnimations(): Animation[] {
    return Array.from(this.animations.values());
  }

  /**
   * How far an object is currently drawn from where it is authored, counting
   * only anchored transforms holding a pivot still.
   *
   * This is the conversion between a point picked on the canvas and the value
   * an animation has to store to land the object there. It is deliberately not
   * `props` minus `baseProps`: that difference also contains the displacement
   * the animations are producing, and an editor that subtracted it would cancel
   * the very motion it was trying to author.
   *
   * Zero for an object with no animations, whatever the map happens to hold —
   * an object nothing animates cannot be held off its authored position, and
   * saying so here means a deleted animation can never leave a phantom behind.
   */
  public getAnchorCompensation(objId: string): Point {
    if (this.getObjectAnimations(objId).length === 0) return { x: 0, y: 0 };
    return this.anchorCompensation.get(objId) ?? { x: 0, y: 0 };
  }

  /** Every animation targeting one object, in the scene's animation order. */
  public getObjectAnimations(objId: string): Animation[] {
    return this.animations.filter(anim => anim.objId === objId);
  }

  /**
   * Re-inserts a previously removed object (undo of a delete, redo of an add).
   * `index` is its former position in the object map, which *is* the stacking
   * order — without it the object always comes back on top of the layer.
   */
  public restoreObject(serializedObj: SceneObject, index?: number): void {
    const { id, type, props, baseProps } = serializedObj;

    const obj: SceneObject = {
      id,
      type,
      props: { ...props },
      baseProps: baseProps ? { ...baseProps } : { ...props } as ObjectProps,
    };

    if (index !== undefined && index >= 0 && index < this.objects.size) {
      // Map iteration order is insertion order, so re-inserting mid-stack means
      // rebuilding the map with the object spliced back into its old slot.
      const entries = Array.from(this.objects.entries());
      entries.splice(index, 0, [id, obj]);
      this.objects = new Map(entries);
    } else {
      this.objects.set(id, obj);
    }

    this.emit('object:created', obj);
  }

  /** Current stacking position of an object, or -1 if it isn't in the scene. */
  public getObjectIndex(id: string): number {
    let i = 0;
    for (const key of this.objects.keys()) {
      if (key === id) return i;
      i++;
    }
    return -1;
  }

  /**
   * Re-inserts a previously removed animation (undo of a delete, redo of an add).
   * `index` restores the animation's original slot in the list so the order shown
   * in the animation panel survives an undo/redo round-trip.
   */
  public restoreAnimation(serializedAnim: Animation, index?: number): void {
    const anim: Animation = {
      ...serializedAnim,
      // The same rule the two authoring paths apply, because this is a third
      // way in: a paste and an undo both arrive here without passing `add`.
      ...sanitizeAnimationTiming(serializedAnim.delay, serializedAnim.duration),
      from: { ...serializedAnim.from },
      to: { ...serializedAnim.to },
      ...(serializedAnim.initialProps ? { initialProps: { ...serializedAnim.initialProps } } : {}),
      ...(serializedAnim.waypoints ? { waypoints: serializedAnim.waypoints.map(w => ({ ...w })) } : {}),
      ...(serializedAnim.bezier ? { bezier: serializedAnim.bezier.map(b => ({ ...b })) as BezierPoints } : {}),
      ...(serializedAnim.objectPath ? { objectPath: { ...serializedAnim.objectPath } } : {}),
    };

    // The easing function isn't serializable, so rebuild it from its name when we have one.
    if (anim.easingName) {
      anim.easing = getEasingFunction(anim.easingName, anim.customEasing);
    } else if (typeof anim.easing !== 'function') {
      anim.easing = (t: number) => t;
    }

    anim.done = false;
    anim.paused = false;

    if (index !== undefined && index >= 0 && index < this.animations.length) {
      this.animations.splice(index, 0, anim);
    } else {
      this.animations.push(anim);
    }

    this.recalculateDerivedAnimations(anim.objId);
    this.seekAll(this.getCurrentTime());
  }

  public addPath(id: string, type: PathType, data: BezierPoints | Point[] | PathFunction): void {
    this.paths.set(id, { type, data });
  }

  public removePath(id: string): void {
    this.paths.delete(id);
  }

  public getPath(id: string): PathObject | undefined {
    return this.paths.get(id);
  }

  public add(config: AnimationConfig): Animation {
    // Same collision reasoning as genId(): two animations added within one
    // millisecond previously had a one-in-a-thousand chance of sharing an
    // identifier, which a batch paste makes likely rather than remote.
    this.idCounter += 1;
    const id = `anim_${config.obj.id}_${this.idCounter.toString(36)}_${Date.now().toString(36)}`;

    const easing = config.easingName
      ? getEasingFunction(config.easingName, config.customEasing)
      : (config.easing || ((t: number) => t));

    const initProps = { ...config.obj.props };
    if (config.obj.props.gradientStart) initProps.gradientStart = { ...config.obj.props.gradientStart };
    if (config.obj.props.gradientEnd) initProps.gradientEnd = { ...config.obj.props.gradientEnd };

    const clonedFrom = config.from ? { ...config.from } : undefined;
    if (clonedFrom) {
      if (clonedFrom.gradientStart) clonedFrom.gradientStart = { ...clonedFrom.gradientStart };
      if (clonedFrom.gradientEnd) clonedFrom.gradientEnd = { ...clonedFrom.gradientEnd };
    }

    const clonedTo = config.to ? { ...config.to } : undefined;
    if (clonedTo) {
      if (clonedTo.gradientStart) clonedTo.gradientStart = { ...clonedTo.gradientStart };
      if (clonedTo.gradientEnd) clonedTo.gradientEnd = { ...clonedTo.gradientEnd };
    }

    const timing = sanitizeAnimationTiming(config.delay, config.duration);

    const anim: Animation = {
      id,
      objId: config.obj.id,
      type: config.type,
      name: config.name,
      lane: config.lane,
      duration: timing.duration,
      delay: timing.delay,
      from: clonedFrom || {},
      to: clonedTo || {},
      hasCustomFrom: config.hasCustomFrom,
      anchor: config.anchor,
      easing: easing,
      easingName: config.easingName,
      customEasing: config.customEasing,
      onComplete: config.onComplete,
      done: false,
      paused: false,
      path: config.path,
      bezier: config.bezier,
      waypoints: config.waypoints,
      pathRef: config.pathRef,
      objectPath: config.objectPath,
      orientation: config.orientation,
      motionBlur: config.motionBlur,
      motionBlurIntensity: config.motionBlurIntensity,
      textAnim: config.textAnim,
      initialProps: initProps
    };

    this.animations.push(anim);
    this.recalculateDerivedAnimations(config.obj.id);
    return anim;
  }

  public updateAnimation(id: string, updates: Partial<Animation>): void {
    const index = this.animations.findIndex(a => a.id === id);
    if (index !== -1) {
      const anim = this.animations[index];
      const updatedAnim: Animation = {
        ...anim,
        ...updates,
      };
      // A timeline drag or a typed field can hand over a negative or NaN value;
      // both leave the animation permanently incomplete.
      const timing = sanitizeAnimationTiming(updatedAnim.delay, updatedAnim.duration);
      updatedAnim.delay = timing.delay;
      updatedAnim.duration = timing.duration;
      if (updates.easingName !== undefined || updates.customEasing !== undefined) {
        updatedAnim.easing = getEasingFunction(updatedAnim.easingName, updatedAnim.customEasing);
      }
      if (updates.delay !== undefined || updates.duration !== undefined) {
        updatedAnim.done = false;
      }
      this.animations[index] = updatedAnim;
      this.recalculateDerivedAnimations(updatedAnim.objId);
      const currentTime = this.getCurrentTime();
      this.seekAll(currentTime);
    }
  }

  public recalculateDerivedAnimations(objId: string): void {
    const obj = this.objects.get(objId);
    if (!obj) return;

    const objAnims = this.animations
      .filter(a => a.objId === objId)
      .sort((a, b) => a.delay - b.delay);

    if (objAnims.length === 0) return;

    const currentPropState: Partial<ObjectProps> = { ...(obj.baseProps || obj.props) };

    for (const anim of objAnims) {
      const animIndex = this.animations.findIndex(a => a.id === anim.id);
      let targetAnim = this.syncFollowedTarget(anim);
      // Read before the target is applied, because a straight move measures its
      // heading between where it starts and where it ends.
      const turnedTo = this.orientedEndRotation(targetAnim, currentPropState, this.activeScene);

      if (!honoursCustomFrom(anim)) {
        // Automatically derive initial properties for keys present in anim.to
        const newFrom: Partial<ObjectProps> = { ...targetAnim.from };
        for (const propKey of Object.keys(targetAnim.to || {}) as (keyof ObjectProps)[]) {
          if (currentPropState[propKey] !== undefined) {
            (newFrom as Record<keyof ObjectProps, unknown>)[propKey] = currentPropState[propKey];
          }
        }
        targetAnim = { ...targetAnim, from: newFrom };
      }

      if (animIndex !== -1 && targetAnim !== anim) {
        this.animations[animIndex] = targetAnim;
      }

      // Update currentPropState with targetAnim.to values so subsequent animations chain off targetAnim.to
      for (const [propKey, propVal] of Object.entries(targetAnim.to || {})) {
        if (propVal !== undefined) {
          (currentPropState as Record<string, unknown>)[propKey] = propVal;
        }
      }

      // Last, because a move that turns the object owns the angle it ends on:
      // the evaluation skips any authored `to.rotate` for the same reason, and
      // the two have to agree or the next animation starts somewhere the object
      // never was.
      if (turnedTo !== null) currentPropState.rotate = turnedTo;
    }
  }

  public removeAnimation(id: string): void {
    const anim = this.animations.find((a) => a.id === id);

    // Remove from the list first so seekAll doesn't re-process the deleted animation.
    this.animations = this.animations.filter((a) => a.id !== id);

    if (anim) {
      this.recalculateDerivedAnimations(anim.objId);
      const obj = this.objects.get(anim.objId);
      if (obj) {
        const otherAnims = this.animations.filter(
          (a) => a.objId === anim.objId
        );

        // Where the object is drawn now that this animation is gone.
        //
        // If anything still animates it, `seekAll` below works that out from
        // the document at the current playhead, and nothing needs deciding
        // here. If nothing does, evaluation will not revisit the object at all
        // — it only seeds objects that own animations — so the frame has to be
        // set from the baseline explicitly.
        //
        // The baseline, and not `anim.initialProps`: that is a snapshot taken
        // when the animation was added, and it stops being true the moment the
        // object is moved afterwards. Restoring it put the object back where it
        // had been before the edit, while the document went on holding the
        // edited position — the two disagreeing is what made the object and its
        // path come apart on screen.
        if (otherAnims.length === 0) {
          // The baseline, and an explicit clear for every key only an animation
          // put on the frame. `update` merges, so without the clear a property
          // an animation named but the object never authored outlived it: a
          // circle resized by an animation kept `props.width` once the
          // animation was deleted, and `getEllipseRadii` reads width ahead of
          // size — so the size field stopped doing anything and the file was
          // written that way.
          //
          // Safe only because nothing animates the object any more. While
          // something still does, the frame is evaluation's to decide and this
          // branch does not run.
          this.update(
            obj,
            { ...orphanedFrameKeys(obj), ...obj.baseProps } as ObjectProps,
            true,
          );
        }

        // If the removed animation was a videoFreeze, explicitly clear the
        // freeze props so nothing downstream goes on holding the video at the
        // frame it was frozen on. This must happen even when `seekAll` would
        // not revisit this object — it has no remaining animations to revisit
        // it for.
        if (anim.type === AnimationType.VideoFreeze) {
          const remainingFreezeAnims = otherAnims.filter(
            (a) => a.type === AnimationType.VideoFreeze
          );
          if (remainingFreezeAnims.length === 0) {
            // Through update(), not by mutating props: the editor treats a new
            // props object as the signal that an object needs redrawing, and
            // seekAll below will not revisit an object with no animations left.
            this.update(obj, { videoFreezeTime: undefined }, true);
          }
        }

        // Same reasoning for the last text animation: with none left, evaluate
        // never visits this object again, so the frame list it wrote would stay
        // on the props forever and keep animating glyphs nothing is driving.
        if (anim.textAnim && !otherAnims.some(a => a.textAnim)) {
          this.update(obj, { textAnimations: undefined }, true);
        }

        // And the same for the last blurred move: the smear is written by the
        // fold, so with nothing left to visit this object it would stay on the
        // props and go on streaking an object that has stopped.
        if (anim.motionBlur && !otherAnims.some(a => a.motionBlur)) {
          this.update(obj, { motionSmear: undefined }, true);
        }
      }
    }

    const currentTime = this.getCurrentTime();
    this.seekAll(currentTime);

    this.emit('animation:removed', { id });
  }

  public stop(): void {
    this.running = false;
    this.seekAll(0);
    this.animations.forEach((anim) => {
      anim.done = false;
      anim.paused = true;
    });
  }

  /** The named scene, or the active one when no name is given. */
  private sceneOrActive(sceneId?: string): RuntimeScene | undefined {
    return sceneId === undefined ? this.activeScene : this.scenes.get(sceneId);
  }

  /**
   * Trims the animations of one scene that run past its duration.
   *
   * `delay` and `duration` are shown in the animation list, so a clamped
   * animation is replaced rather than edited in place — the panel's cards
   * compare by reference and would otherwise keep displaying the old timing.
   *
   * Takes the scene rather than assuming the active one, because retiming is
   * something a scene list can do to a scene the user is not standing in.
   * Defaults to the active scene, so the settings window's call reads as it
   * always did.
   *
   * Returns the animations it replaced, in their original form. The caller is a
   * command that has to put them back: shortening a scene used to truncate
   * timings with no history entry at all, so restoring the old duration did not
   * restore them and the numbers were simply gone.
   */
  public clampAnimationsToDuration(maxDuration: number, sceneId?: string): Animation[] {
    const scene = this.sceneOrActive(sceneId);
    if (!scene) return [];

    const replaced: Animation[] = [];
    scene.animations = scene.animations.map((anim) => {
      if (anim.delay >= maxDuration) {
        replaced.push(anim);
        return { ...anim, delay: Math.min(anim.delay, maxDuration), duration: 0, done: true };
      }
      if (anim.delay + anim.duration > maxDuration) {
        replaced.push(anim);
        return { ...anim, duration: maxDuration - anim.delay, done: false };
      }
      return anim;
    });

    return replaced;
  }

  /**
   * Puts back animations a clamp replaced, by identity.
   *
   * Matched on `id` rather than by position, because anything else the user did
   * between the clamp and the undo may have reordered the list.
   */
  public restoreAnimationTimings(replaced: readonly Animation[], sceneId?: string): void {
    const scene = this.sceneOrActive(sceneId);
    if (!scene || replaced.length === 0) return;

    const byId = new Map(replaced.map(anim => [anim.id, anim]));
    scene.animations = scene.animations.map(anim => byId.get(anim.id) ?? anim);
  }

  // `pause(obj)` and `resume(obj)` used to sit here, stopping and starting one
  // object's animations while the rest of the timeline kept running. Nothing in
  // the editor ever called them, and they cannot be expressed against a single
  // timeline clock: an animation held back on its own would need a clock of its
  // own, which is the divergence between playback and scrubbing that this
  // rewrite removes. They are gone rather than left in place doing nothing.

  /**
   * Stops playback, and records where it stopped.
   *
   * `atTime` is the position the *playhead* settled on, and the caller should
   * pass it. Reading the clock here instead is what it used to do, and the two
   * are not the same number: this loop switches itself off once the last
   * animation and the last video are over, which on a scene with a long static
   * tail is well before the playhead reaches the end. `playOffset` was left
   * behind at that earlier moment, and since every edit re-evaluates the scene
   * at `getCurrentTime()`, the next property change after a play-through
   * snapped the whole scene backwards while the ruler stayed put.
   */
  public pauseAll(atTime?: number): void {
    this.animations.forEach((anim) => {
      if (!anim.done && !anim.paused) {
        anim.paused = true;
      }
    });
    const time = atTime ?? this.getCurrentTime();
    this.running = false;
    this.setPlayOffset(time);
  }

  /**
   * Moves the playhead's origin, and the only place it moves.
   *
   * Every read of the clock adds to this number rather than recomputing it, so
   * one non-finite time makes `getCurrentTime` NaN for the rest of the session:
   * a later seek adds to what is already there. Nothing downstream recovers —
   * the whole scene evaluates at NaN and every object's frame is NaN with it.
   *
   * A time that is not a number leaves the playhead where it was. Answering
   * with 0 instead would silently rewind the user's scene, which is a worse
   * failure than a seek that did nothing.
   *
   * Returns whether the move happened, so a caller that was going to evaluate
   * at that time can stand down as well.
   */
  private setPlayOffset(time: number): boolean {
    if (!Number.isFinite(time)) return false;
    this.playOffset = time;
    return true;
  }

  private getCurrentTime(): number {
    if (!this.running) return this.playOffset;
    return (performance.now() - this.playStartTime) + this.playOffset;
  }

  /**
   * Where the transport is.
   *
   * Public so the timeline can *read* the playhead rather than integrate a
   * second one of its own from the same `performance.now()`. Two independent
   * integrations of the same wall clock agree only where something marries
   * them, and what married these two was the transport's edges — play, pause,
   * seek — with everything between them a window where the runtime believed one
   * time and the ruler drew another.
   */
  public getPlayheadTime(): number {
    return this.getCurrentTime();
  }

  public resumeAll(timeOffset: number = 0): void {
    if (!this.setPlayOffset(timeOffset)) return;
    const now = performance.now();
    this.playStartTime = now;

    this.animations.forEach((anim) => {
      anim.paused = false;
      anim.done = (timeOffset - anim.delay) >= anim.duration;
    });

    this.seekAll(timeOffset);
    if (!this.running) {
      this.running = true;
      requestAnimationFrame(this.loop.bind(this));
    }
  }

  /**
   * Scene state at a timeline position, expressed as a property patch per object.
   *
   * This is the engine's only evaluator. Scrubbing and playback both route
   * through it, which is what makes a frame of preview and a scrub to the same
   * timestamp produce the same scene. They used to be computed separately:
   * scrubbing rebuilt state from the timeline, while playback advanced the
   * previous frame's state and applied only the animations still in flight.
   * Those two agree in the simple cases and part company in any case where a
   * finished animation still owns a property, so they are now one function.
   *
   * Evaluation is a fold over the timeline. Each animated object starts from its
   * base properties and every animation whose delay has passed is applied on
   * top, in delay order, finished ones at full progress. Nothing here reads the
   * previous frame, which is the property the whole design rests on.
   */
  private evaluate(time: number, scene: RuntimeScene = this.activeScene): Map<string, Partial<ObjectProps>> {
    const objectUpdates = new Map<string, Partial<ObjectProps>>();

    // Anchor compensation is rebuilt from scratch for this scene, never merged
    // into what was there before. A stale entry here is indistinguishable from
    // a real one at the point it is read, and the last version of this map kept
    // entries for animations that had since been deleted or un-anchored, which
    // put objects at coordinates nobody asked for.
    for (const objId of scene.objects.keys()) this.anchorCompensation.delete(objId);

    // Baseline for every animated object: defaults underneath, base properties
    // over them. Without this, a property released by a finished animation would
    // keep the last value that animation gave it.
    const driven = drivenKeysByObject(scene.animations);
    for (const anim of scene.animations) {
      if (objectUpdates.has(anim.objId)) continue;
      const obj = scene.objects.get(anim.objId);
      if (!obj) continue;
      objectUpdates.set(anim.objId, {
        ...restingDefaults(driven.get(anim.objId)),
        ...(obj.baseProps || obj.props),
        // Named unconditionally, unlike everything above it, because it is not
        // a property the user authors: the fold *adds* it while a blurred move
        // is running and simply stops adding it otherwise. Absent is not the
        // same as present-and-undefined to `changesAnything`, so a frame that
        // merely stopped smearing looked identical to the one before it — no
        // `object:updated`, no Konva sync, no re-render. Turning motion blur
        // off on an existing animation therefore did nothing until something
        // else disturbed the object, and a smear already written stayed on the
        // props for good once the playhead passed the end of its move.
        motionSmear: undefined,
      });
    }

    // Design mode ends here: the baseline is the scene, whatever the playhead
    // says. Returning before the fold rather than reverting afterwards is what
    // makes the mode exact — no animation is ever applied, so none of them can
    // leave a property behind.
    if (this.animationsSuppressed) return objectUpdates;

    // A text entrance is eligible before its delay as well as after it. Its
    // resting state is "not yet arrived", and the fold has no other way to say
    // that: filtering it out leaves the text fully drawn until the instant the
    // animation begins, at which point it vanishes and re-enters.
    const eligible = scene.animations
      .filter(anim => scene.objects.has(anim.objId)
        && (time >= anim.delay || anim.textAnim?.mode === 'in'))
      .sort((a, b) => a.delay - b.delay);

    /**
     * Pivot compensation, accumulated apart from the property fold.
     *
     * Deliberately not written into the folded context inside the loop: that
     * context is what the next animation reads as its `from` fallback, so a
     * translation baked in there would be re-derived as an authored value and
     * then dropped at the far end of that animation.
     */
    const anchorShifts = new Map<string, Point>();
    /**
     * The ride anchor per object, for anchored movements.
     *
     * A movement's anchor correction is a property of the object rather than
     * of any one animation: chained moves hand the same point from path to
     * path, so the correction is worked out once per object after the fold,
     * from the state the whole frame agreed on. What lands here is which
     * anchor rides: the latest-started anchored movement in delay order —
     * the one now holding the object's position — and it stays the answer
     * once finished, because a completed ride keeps the anchor on the point
     * it landed it.
     */
    const anchorRides = new Map<string, AnchorPoint>();
    /** Group extents, resolved at most once each per evaluation. */
    const groupBoundsCache = new Map<string, Bounds>();
    /**
     * Text animations per object, collected apart from the property fold.
     *
     * The fold is last-writer-wins per key, which cannot express "add to what is
     * already there", and reading the accumulating list back out of the folded
     * context would append to whatever the baseline was carrying from the frame
     * before. Built here and written home once, so the list is new on every
     * evaluation and holds exactly this frame's animations, in delay order.
     */
    const activeText = new Map<string, ActiveTextAnimation[]>();
    /**
     * Motion-blur smears per object, collected apart from the property fold.
     *
     * Written home once at the end rather than into the folded context, for the
     * reason the text list is: the context is what the next animation reads as
     * its `from` fallback, and a renderer-only value in there would be picked up
     * as if it were an authored property.
     */
    const activeSmear = new Map<string, Point>();

    for (const anim of eligible) {
      const started = time >= anim.delay;
      const elapsed = time - anim.delay;
      const progress = !started
        ? 0
        : anim.duration === 0
          ? 1
          : Math.max(0, Math.min(elapsed / anim.duration, 1));

      if (anim.textAnim) {
        const list = activeText.get(anim.objId);
        const entry = activeTextAnimation(anim, anim.textAnim, progress);
        if (list) list.push(entry);
        else activeText.set(anim.objId, [entry]);
      }

      // An animation that has not started contributes its resting text state and
      // nothing else. Interpolating properties at progress 0 would let a text
      // animation pin whatever else it carried from the start of the timeline,
      // and would feed an anchor shift for a pivot it has not reached yet.
      if (!started) continue;

      const eased = anim.easing(progress);
      const context = objectUpdates.get(anim.objId) || {};
      const newProps = this.calculateAnimationProps(anim, eased, context, scene);
      const applied = { ...context, ...newProps };
      objectUpdates.set(anim.objId, applied);

      // Last writer wins, exactly as the property fold decides position: where
      // two blurred moves overlap, the later one is the one that says where the
      // object is, so it is the one that says how it is smeared getting there.
      // Summing them would streak an object along a path it never took.
      if (anim.motionBlur) {
        const smear = this.moveSmear(anim, progress, context, scene);
        if (smear) activeSmear.set(anim.objId, smear);
        else activeSmear.delete(anim.objId);
      }

      // Absent, not 'center', is what means "as before" — so an untouched
      // project never reaches this arithmetic at all.
      if (!anim.anchor) continue;
      const obj = scene.objects.get(anim.objId);
      if (!obj) continue;

      /**
       * A movement hands its anchor the other job: not holding a point still
       * while the body transforms, but naming the point that rides the path —
       * from the path's first frame, not converging onto it. Pinning the
       * anchor to the path also holds it still across any transform the
       * animation's target bag carries — a fixed point does not move — so the
       * pivot compensation below is neither needed nor wanted here: it would
       * drag the anchor off the path it has just been pinned to. The
       * correction itself is built after the fold, once per object.
       */
      if (isPathAnimType(anim.type)) {
        anchorRides.set(anim.objId, anim.anchor);
        continue;
      }

      /**
       * Each animation is compensated across its own step, against the state it
       * found rather than against the object's baseline.
       *
       * Summing per-step deltas rather than correcting once at the end is what
       * keeps two animations with different anchors from fighting: at the
       * moment an animation becomes eligible its step is empty, so its delta
       * enters from zero instead of retroactively re-pivoting whatever came
       * before it about an anchor the user never associated with it. Where the
       * anchors agree the sum telescopes to exactly the same answer.
       */
      // A group is measured by what it contains, from those members' resting
      // state, so the pivot stays put while they animate. Computed once per
      // group per evaluation rather than per animation.
      let bounds: Bounds | null | undefined;
      if (obj.type === 'group') {
        bounds = groupBoundsCache.get(obj.id);
        if (bounds === undefined) {
          bounds = getGroupContentBounds(
            Array.from(scene.objects.values()),
            obj.id,
            this.measureSize ?? undefined,
          );
          groupBoundsCache.set(obj.id, bounds);
        }
      }

      const delta = anchorShift(obj.type, anim.anchor, context, applied, this.measureSize, bounds);
      if (!delta || (delta.x === 0 && delta.y === 0)) continue;

      const running = anchorShifts.get(anim.objId);
      anchorShifts.set(anim.objId, running
        ? { x: running.x + delta.x, y: running.y + delta.y }
        : delta);
    }

    /**
     * The ride corrections, one per object with an anchored movement.
     *
     * Measured on the state the whole fold produced, because the answer is
     * "where does this object's anchor render" — a question about the object,
     * not about whichever animation happens to be the last one read. Applied
     * in full from the movement's first frame: the anchor sits on the path's
     * opening point the moment the animation begins and on the authored
     * point when it ends, so the chosen corner travels the path the user
     * drew instead of easing onto it.
     */
    for (const [objId, ride] of anchorRides) {
      const obj = scene.objects.get(objId);
      const props = objectUpdates.get(objId);
      if (!obj || !props) continue;

      // The same rule the pivot pass applies: a group is measured by what it
      // contains, from those members' resting state, cached once each.
      let bounds: Bounds | null | undefined;
      if (obj.type === 'group') {
        bounds = groupBoundsCache.get(obj.id);
        if (bounds === undefined) {
          bounds = getGroupContentBounds(
            Array.from(scene.objects.values()),
            obj.id,
            this.measureSize ?? undefined,
          );
          groupBoundsCache.set(obj.id, bounds);
        }
      }

      const vector = anchorRideVector(obj.type, ride, props, this.measureSize, bounds);
      if (!vector) continue;
      // A zero vector — the centre anchor, or an anchor sitting on a group's
      // pivot — is a ride with no opinion. It must not take the channel over
      // from a pivot that is still holding, because a centre anchor on a
      // movement means the unanchored move it always was.
      if (vector.x === 0 && vector.y === 0) continue;

      /**
       * The ride takes over the position channel outright, replacing any
       * pivot correction rather than adding to it: both are answers to "where
       * does this object sit", and summing them counts the pivot twice.
       * While an anchored movement runs — and afterwards, for it stays
       * eligible at full progress — the anchor is pinned to the path, and a
       * pinned point is one a pivot cannot also claim.
       */
      anchorShifts.set(objId, { x: -vector.x, y: -vector.y });
    }

    for (const [objId, list] of activeText) {
      const props = objectUpdates.get(objId);
      if (props) objectUpdates.set(objId, { ...props, textAnimations: list });
    }

    for (const [objId, smear] of activeSmear) {
      const props = objectUpdates.get(objId);
      if (props) objectUpdates.set(objId, { ...props, motionSmear: smear });
    }

    for (const [objId, shift] of anchorShifts) {
      this.anchorCompensation.set(objId, shift);
      const props = objectUpdates.get(objId);
      if (!props) continue;
      objectUpdates.set(objId, {
        ...props,
        x: (props.x ?? 0) + shift.x,
        y: (props.y ?? 0) + shift.y,
      });
    }

    return objectUpdates;
  }

  /**
   * Bring each animation's own bookkeeping into line with the timeline position.
   *
   * The per-animation clock fields are no longer what evaluation reads — the
   * timeline position is — and they are *not* in the saved file either, which
   * `SerializableAnimation` omits them from. `done` is the one with a live
   * reader, in the completion edge below, and it is written here for every
   * scene. The rest are kept truthful because the transport still reasons about
   * them, not because anything outside this file does. Completion callbacks fire only
   * on the playback path: scrubbing across the end of an animation is not the
   * same event as playing through it, and firing callbacks while the user drags
   * the playhead would run them dozens of times a second.
   */
  private syncAnimationClocks(time: number, fireCallbacks: boolean, scene: RuntimeScene = this.activeScene): void {
    for (const anim of scene.animations) {
      const elapsed = time - anim.delay;
      const finished = scene.objects.has(anim.objId) ? elapsed >= anim.duration : true;
      if (fireCallbacks && finished && !anim.done && anim.onComplete) {
        anim.onComplete();
      }
      anim.done = finished;
    }
  }

  /** Commit an evaluation to the scene, skipping objects it would not change. */
  private applyUpdates(updates: Map<string, Partial<ObjectProps>>, scene: RuntimeScene = this.activeScene): void {
    updates.forEach((props, objId) => {
      const obj = scene.objects.get(objId);
      if (obj && changesAnything(obj.props, props)) {
        this.update(obj, props, true);
      }
    });
  }

  public setSizeMeasure(measure: SizeMeasure | undefined): void {
    this.measureSize = measure;
  }

  public isAnimationsSuppressed(): boolean {
    return this.animationsSuppressed;
  }

  /**
   * Turns animation evaluation off (design mode) or back on.
   *
   * Re-evaluates immediately, because the scene on screen is the previous
   * mode's answer and nothing else would revisit it until the next seek.
   */
  public setAnimationsSuppressed(suppressed: boolean): void {
    if (this.animationsSuppressed === suppressed) return;
    this.animationsSuppressed = suppressed;
    this.seekAll(this.getCurrentTime());
  }

  /**
   * Every scene's state at one timeline position.
   *
   * Both ways of moving through the timeline land here, so a played frame and a
   * scrubbed one cannot disagree about which scenes they moved. Playback used
   * to evaluate the active scene alone while a seek evaluated all of them, so a
   * play-through left every other scene frozen at whatever frame the play
   * started from — nothing paints a background scene, but that stale frame is
   * what the file was written from and what a scene switch arrived in.
   *
   * Callbacks are the only real difference between the two and stay a
   * parameter: playing through the end of an animation is an event, dragging
   * across it is not.
   */
  private applyEverywhere(time: number, fireCallbacks: boolean): void {
    for (const scene of this.scenes.values()) {
      const updates = this.evaluate(time, scene);
      this.syncAnimationClocks(time, fireCallbacks, scene);
      this.applyUpdates(updates, scene);
    }
  }

  /**
   * What one object's properties would evaluate to at a moment, without going
   * there.
   *
   * The document is not moved: no clocks are synchronised, no updates are
   * applied, nothing is announced and no other scene is touched. It exists
   * because asking "what is this object's volume at t?" was being answered by
   * seeking the whole document to t — twenty times per second of export, which
   * is twelve thousand full evaluations of every scene before the first frame,
   * each one paying for a Konva sync and a React refresh of a frame nobody is
   * looking at.
   *
   * Answered through the evaluator rather than by folding the animations again
   * somewhere else. A second implementation would have to reproduce the
   * easing, the delay and duration semantics and the order two overlapping
   * animations resolve in — and the moment it drifted, an exported fade would
   * differ from the previewed one with nothing to say why.
   */
  public propsAt(time: number, objectId: string): Partial<ObjectProps> | undefined {
    // Through the scene rather than `this.objects`, which is a getter onto the
    // *active* scene — so asking about an object in any other one answered with
    // nothing at all.
    const scene = this.sceneHolding(objectId);
    const obj = scene?.objects.get(objectId);
    if (!scene || !obj) return undefined;

    const evaluated = this.evaluate(time, scene).get(objectId);
    return { ...(obj.baseProps ?? obj.props), ...evaluated };
  }

  /** The scene an object belongs to, or undefined if no scene holds it. */
  private sceneHolding(objectId: string): RuntimeScene | undefined {
    for (const scene of this.scenes.values()) {
      if (scene.objects.has(objectId)) return scene;
    }
    return undefined;
  }

  /**
   * Moves the whole document to a timeline position.
   *
   * Every scene is evaluated, not just the active one. A scene's state at time
   * *t* is a function of that scene and *t* alone, and making it depend on which
   * scene the user happens to have selected would be a second, contradictory
   * answer to the same question — one that would surface the moment two canvases
   * are on screen at once.
   */
  public seekAll(time: number): void {
    if (!this.setPlayOffset(time)) return;
    // Seeking during playback moves the origin as well as the offset. Without
    // this the elapsed time already on the clock would be counted a second time.
    if (this.running) {
      this.playStartTime = performance.now();
    }

    this.applyEverywhere(time, false);
  }

  /**
   * How far this animation smears the object it is moving, on this frame.
   *
   * Analytic rather than remembered, for the reason the whole evaluator is:
   * nothing here reads the previous frame, so a velocity carried across frames
   * would be wrong the instant the user scrubbed. The animation's own position
   * is resampled either side of the current progress and differenced, which
   * picks up the easing as well as the path — so an ease-out move smears hard
   * as it leaves and arrives crisp, and a bezier smears along its tangent
   * rather than along the straight line between its ends.
   *
   * Null once the animation is over. At full progress the object has stopped,
   * and a curve with speed left at its end — a linear one — would otherwise
   * leave it smeared for the rest of the timeline.
   *
   * Only called for an animation whose blur is switched on; the caller gates it
   * so an unblurred move costs nothing but the flag read.
   */
  private moveSmear(
    anim: Animation,
    progress: number,
    context: Partial<ObjectProps>,
    scene: RuntimeScene,
  ): Point | null {
    if (progress >= 1) return null;

    const before = Math.max(0, progress - MOTION_BLUR_EPSILON);
    const after = Math.min(1, progress + MOTION_BLUR_EPSILON);
    const span = after - before;
    if (span <= 0) return null;

    // The same folded context for both samples: it is this frame's state, and
    // the difference being taken is the animation's own travel through it.
    const from = this.calculateAnimationProps(anim, anim.easing(before), context, scene);
    const to = this.calculateAnimationProps(anim, anim.easing(after), context, scene);

    const smear = smearVector(
      { x: ((to.x ?? 0) - (from.x ?? 0)) / span, y: ((to.y ?? 0) - (from.y ?? 0)) / span },
      anim.duration,
      normaliseMotionBlurIntensity(anim.motionBlurIntensity),
    );
    return smear.x === 0 && smear.y === 0 ? null : smear;
  }

  private calculateAnimationProps(
    anim: Animation,
    eased: number,
    currentContextProps: Partial<ObjectProps> = {},
    scene: RuntimeScene = this.activeScene,
  ): Partial<ObjectProps> {
    let newProps: Partial<ObjectProps> = {};

    if (anim.path) {
      newProps = anim.path(eased);
    } else if (anim.pathRef) {
      // From the scene being evaluated, not the active one: paths are scene
      // state, and evaluation walks the whole document.
      const pathObj = scene.paths.get(anim.pathRef);
      if (pathObj) {
        if (pathObj.type === 'bezier') {
          const point = bezierPoint(pathObj.data as BezierPoints, eased);
          newProps = { x: point.x, y: point.y };
        } else if (pathObj.type === 'waypoints') {
          const point = waypointPoint(pathObj.data as Point[], eased);
          newProps = { x: point.x, y: point.y };
        } else if (pathObj.type === 'function') {
          newProps = (pathObj.data as PathFunction)(eased);
        }
      }
    } else if (anim.objectPath) {
      // From the scene being evaluated, not the active one, for the reason the
      // branch above gives: evaluation walks the whole document.
      const guide = scene.objects.get(anim.objectPath.shapeId);
      const frame = sampleObjectPath(anim.objectPath, guide, eased, guideFrames(
        Array.from(scene.objects.values()), anim.objectPath.shapeId, anim.objId,
      ));
      // A reference that no longer resolves contributes nothing rather than
      // sending the object to the origin, which is a real place on the stage.
      if (frame) newProps = { x: frame.x, y: frame.y };
    } else if (anim.bezier) {
      const point = bezierPoint(anim.bezier, eased);
      newProps = { x: point.x, y: point.y };
    } else if (anim.waypoints) {
      const point = waypointPoint(anim.waypoints, eased);
      newProps = { x: point.x, y: point.y };
    }

    // Turning the object to face the way it is going is a property of the move
    // and not of any one movement type, so it is applied here rather than in
    // any of the branches above. Measured from the angle the object was drawn
    // at, so an arrow drawn at 45 degrees stays 45 degrees off its direction of
    // travel however many oriented moves ran before this one.
    if (anim.orientation === 'local') {
      const heading = this.moveHeading(anim, eased, currentContextProps, scene);
      if (heading !== null) newProps.rotate = this.drawnRotation(anim.objId, scene) + heading;
    }

    // A text animation writes no properties at all: it is drawn per glyph from
    // the frame list `evaluate` collects, so that two of them can stand on one
    // object without sharing a channel.
    if (anim.type === AnimationType.VideoFreeze) {
      // Use a user-supplied freeze time if explicitly set (> 0),
      // otherwise default to the timeline position at which the freeze starts.
      const explicitFreezeTime = anim.to?.videoFreezeTime;
      newProps.videoFreezeTime = explicitFreezeTime === -1
        ? -1
        : (explicitFreezeTime != null && explicitFreezeTime > 0)
          ? explicitFreezeTime
          : anim.delay / MS_PER_SECOND;
    }

    if (anim.type === 'morph' || anim.to?.paths || anim.to?.pathPoints) {
      const fromPaths = anim.from?.paths ||
        currentContextProps.paths ||
        anim.initialProps?.paths ||
        getShapePaths(currentContextProps);

      const toPaths = anim.to?.paths ||
        (anim.to?.pathPoints ? getShapePaths(anim.to) : undefined) ||
        getShapePaths(currentContextProps);

      if (fromPaths.length > 0 && toPaths.length > 0) {
        newProps.paths = interpolateShapePaths(fromPaths, toPaths, eased);
        newProps.pathPoints = newProps.paths[0]?.pathPoints || [];
      }
    }

    if (anim.to || anim.from) {
      // The write target for dynamically-keyed interpolation results; values are
      // heterogeneous (number | string | Point | boolean) so per-key soundness
      // can't be expressed — this is the single controlled indirection.
      const propWrites = newProps as Record<keyof ObjectProps, unknown>;
      const animKeys = new Set([
        ...Object.keys(anim.to || {}),
        ...Object.keys(anim.from || {})
      ]) as Set<keyof ObjectProps>;
      for (const key of animKeys) {
        // Skip x or y individually if they were set by path
        if (key === 'x' && newProps.x !== undefined) continue;
        if (key === 'y' && newProps.y !== undefined) continue;
        // Same reason, for the channel a followed path turns the object with.
        if (key === 'rotate' && newProps.rotate !== undefined) continue;
        // And unconditionally for a followed path. Its stored target records
        // where it left the object, so the next animation can chain off it; it
        // is not somewhere to interpolate towards. Reading it as one would keep
        // moving an object whose guide has been deleted.
        if (anim.objectPath && (key === 'x' || key === 'y')) continue;
        // Likewise the angle, for any move that turns the object: the heading
        // decides it, and an authored target would fight it every frame.
        if (anim.orientation === 'local' && key === 'rotate') continue;
        if (key === 'pathPoints' && newProps.pathPoints !== undefined) continue;
        if (key === 'paths' && newProps.paths !== undefined) continue;
        // videoFreezeTime is already resolved above for videoFreeze animations;
        // don't let the generic interpolation overwrite it (it would default to 0).
        if (key === 'videoFreezeTime' && anim.type === AnimationType.VideoFreeze) continue;
        // The renderer's per-frame list, not an interpolable property. The Point
        // branch below matches any pair of objects, arrays included, and would
        // quietly rewrite the list as {x: NaN, y: NaN}.
        if (key === 'textAnimations') continue;
        // A name the object cannot carry as data without losing the method it
        // shadows. Only a hand-made document reaches this.
        if (UNWRITABLE_PROP_KEYS.has(key)) continue;

        const fromVal = resolveAnimatedValue(key, anim.from, currentContextProps, anim.initialProps);
        const toVal = resolveAnimatedValue(key, anim.to, currentContextProps, anim.initialProps);
        // Nothing in the animation, on the object, or in the defaults table
        // knows this key. The chain used to end in a bare 0, which interpolated
        // a property this build does not understand towards a number the
        // document never named — and wrote it onto the object as it went.
        if (fromVal === undefined && toVal === undefined) continue;

        // Ensure numeric interpolation to prevent string concatenation issues
        const start = Number(fromVal);
        const end = Number(toVal);

        if (typeof fromVal === 'boolean' || typeof toVal === 'boolean') {
          propWrites[key] = toVal;
        } else if ((key === 'gradientStart' || key === 'gradientEnd') || (typeof fromVal === 'object' && fromVal !== null && typeof toVal === 'object' && toVal !== null)) {
          const fromObj: Partial<Point> = (fromVal && typeof fromVal === 'object') ? fromVal as Point : {};
          const toObj: Partial<Point> = (toVal && typeof toVal === 'object') ? toVal as Point : {};
          const defaultStartX = key === 'gradientStart' ? (anim.from?.gradientType === 'radial' || anim.to?.gradientType === 'radial' ? 0.5 : 0) : 1;
          const startX = Number(fromObj.x !== undefined ? fromObj.x : defaultStartX);
          const startY = Number(fromObj.y !== undefined ? fromObj.y : 0.5);
          const endX = Number(toObj.x !== undefined ? toObj.x : startX);
          const endY = Number(toObj.y !== undefined ? toObj.y : startY);
          propWrites[key] = {
            x: startX + (endX - startX) * eased,
            y: startY + (endY - startY) * eased,
          };
        } else if ((key.toLowerCase().includes('color') && !key.toLowerCase().includes('opacity')) || (typeof fromVal === 'string' && typeof toVal === 'string' && (fromVal.startsWith('#') || toVal.startsWith('#') || fromVal.startsWith('rgb') || toVal.startsWith('rgb')))) {
          const fromColor = String(fromVal || anim.from?.color || currentContextProps.color || '#ffffff');
          const toColor = String(toVal || anim.to?.color || currentContextProps.color || '#ffffff');
          propWrites[key] = mixColors(fromColor, toColor, eased);
        } else if (!isNaN(start) && !isNaN(end)) {
          const interpolatedVal = start + (end - start) * eased;
          propWrites[key] = interpolatedVal;
          if (key === 'scale') {
            if (!animKeys.has('scaleX')) propWrites.scaleX = interpolatedVal;
            if (!animKeys.has('scaleY')) propWrites.scaleY = interpolatedVal;
          }
        } else {
          // Fallback for non-numeric properties (e.g. discrete strings like gradientType) - jump to end at halfway
          propWrites[key] = eased > 0.5 ? toVal : fromVal;
        }
      }
    }
    return newProps;
  }

  /**
   * One frame of playback.
   *
   * The frame's work is: read the clock, evaluate, commit. Everything specific
   * to playing rather than scrubbing lives here — firing completion callbacks,
   * and deciding whether to ask for another frame — while the evaluation itself
   * is the same call scrubbing makes.
   *
   * The frame timestamp the browser passes in is ignored in favour of the
   * timeline clock, so that playback and every other caller measure time the
   * same way.
   */
  private loop(): void {
    if (!this.running) {
      return;
    }

    const time = this.getCurrentTime();
    this.applyEverywhere(time, true);

    // Playback runs until the timeline is exhausted. A video's own playback is
    // driven by the tick rather than by any animation, so the loop has to stay
    // open past the last animation for as long as one still has footage left.
    //
    // It used to stay open for the whole session instead, on the strength of a
    // video merely being present: a scene with any video never stopped asking
    // for frames and never emitted 'animation:complete', so the state refresh
    // that listener performs never ran at the end of a play.
    const animationEnd = this.animations.reduce(
      (latest, anim) => this.objects.has(anim.objId)
        ? Math.max(latest, anim.delay + anim.duration)
        : latest,
      0,
    );
    const videoEnd = Array.from(this.objects.values()).reduce(
      (latest, obj) => obj.type === 'video'
        ? Math.max(latest, getMediaEnd(obj.props) * MS_PER_SECOND)
        : latest,
      0,
    );
    // The scene's own length is part of where playback ends, not merely the
    // content inside it. Two things went wrong while it was not:
    //
    // The loop asked the *active* scene when to stop and then stepped *every*
    // scene, so a background scene whose content outlives the watched one froze
    // at the moment the watched one ran out — and `getState` serialises the
    // live `props` of every scene, so that frozen frame is what a save wrote.
    //
    // And the transport ran on past it. The store's loop ends at the scene
    // length, so everything between the last animation and the end of the scene
    // was time the ruler counted and the runtime did not.
    //
    // Not widened to the longest scene in the document, which would be the
    // other error: a background scene is meant to show its frame at the moment
    // the playhead holds, and evaluating it past that moment is inventing one.
    const end = Math.max(animationEnd, videoEnd, this.activeScene.duration);

    if (time < end) {
      requestAnimationFrame(this.loop.bind(this));
    } else {
      // Where playback stopped, recorded before the clock is switched off.
      //
      // With `running` false the current time is read straight from
      // `playOffset`, and that still held the moment playback *started* — so
      // once a play had finished the runtime believed it was back at the
      // beginning. Nothing noticed while only playback consulted the clock, but
      // anything asking it to re-evaluate at "now" — an edit made after the
      // animation has run — rewound the whole scene to the start of the play.
      this.playOffset = time;
      this.running = false;
      this.emit('animation:complete');
    }
  }

  public getState(): RuntimeState {
    const now = new Date().toISOString();
    // A document that has never been on disk is created by this save.
    if (this.documentCreated === null) this.documentCreated = now;

    return {
      scenes: this.sceneOrder.map(id => serializeScene(this.scenes.get(id)!)),
      activeSceneId: this.activeSceneId,
      metadata: {
        created: this.documentCreated,
        modified: now,
        version: APP_VERSION,
      },
    };
  }

  /**
   * Replaces the entire document.
   *
   * Every scene is rebuilt through `spawn`, which merges each object type's
   * current defaults underneath the stored properties. That is what lets a file
   * written before a property existed load with a sensible value for it rather
   * than `undefined`, so it is worth the detour over building the objects
   * directly.
   */
  public setState(json: RuntimeState): void {
    this.clearAllScenes();

    this.scenes.clear();
    this.sceneOrder = [];
    this.activeSceneId = '';
    // The date the document has, not the date this build started recording one.
    // Null for a file written before there was a usable `created`, which the next
    // save then stamps — the closest honest answer available.
    this.documentCreated = typeof json.metadata?.created === 'string'
      ? json.metadata.created
      : null;

    const incoming = json.scenes?.length ? json.scenes : [];
    for (const serialized of incoming) {
      const scene: RuntimeScene = {
        id: serialized.id,
        name: serialized.name,
        x: serialized.x,
        y: serialized.y,
        duration: serialized.duration,
        aspectRatio: serialized.aspectRatio,
        carriedOver: sceneLeftovers(serialized),
        objects: new Map(),
        animations: [],
        paths: new Map(),
      };
      this.scenes.set(scene.id, scene);
      this.sceneOrder.push(scene.id);
      // Each scene is filled while it is the active one, so the restore below
      // is the same single-scene code it has always been.
      this.activeSceneId = scene.id;
      this.restoreSceneContents(serialized);
    }

    if (this.sceneOrder.length === 0) {
      // A document with no scenes is not something the editor can show, so one
      // is invented rather than leaving the runtime without an active scene.
      //
      // Not reachable from a project load — the validator refuses an empty
      // scene list and the migrator has already normalised what it did not.
      // `setState` is public, though, and is used as a whole-document reset, so
      // this is the invariant `getActiveScene` rests on rather than a repair
      // the load path relies on. Deleting it makes every unqualified accessor
      // throw after a reset.
      this.addScene({ name: 'Scene 1' });
    }

    this.activeSceneId = this.scenes.has(json.activeSceneId)
      ? json.activeSceneId
      : this.sceneOrder[0];

    // A saved scene carries whatever frame the playhead was on when it was
    // written. Design mode is showing baselines, so it has to be re-evaluated
    // rather than left displaying that frame.
    if (this.animationsSuppressed) {
      this.seekAll(this.getCurrentTime());
    }

    this.emit('scenes:changed');
    this.emit('scene:load');
  }

  /** Fills the active scene from a serialized one. */
  private restoreSceneContents(state: SerializedScene): void {
    if (state.paths) {
      this.paths.clear();
      for (const id in state.paths) {
        this.paths.set(id, state.paths[id]);
      }
    }

    for (const id in state.objects) {
      const objState = state.objects[id];
      // Through `spawn` rather than `restoreObject`, which would take the
      // stored id directly — for the defaults. `spawn` fills in `rotate`,
      // `scale`, `opacity`, the two skews and, for a shape, its points, its
      // closed flag and its colours; `restoreObject` fills in none of them, so
      // switching would change how every file written before those fields
      // existed comes back. The id `spawn` mints is discarded on the next line.
      const obj = this.spawn(objState.type, objState.props);

      // Clean up the auto-generated ID and replace with stored ID
      const autoId = obj.id;
      this.objects.delete(autoId);

      obj.id = id;
      // `props` is the frame the playhead happened to be showing when the file
      // was written. Taking it as the baseline made the animated snapshot the
      // new authored state, and every derived `from` recomputed from it later.
      if (objState.baseProps) {
        obj.baseProps = { ...objState.baseProps };
      }
      this.objects.set(id, obj);
    }

    if (state.animations) {
      this.animations = state.animations.map(runtimeAnimation);
    }

    // Derived `from` values chain off the baseline through each animation's
    // `to`. Restoring both halves separately leaves them consistent only by
    // luck, so they are rebuilt once everything is in place.
    for (const objId of this.objects.keys()) {
      this.recalculateDerivedAnimations(objId);
    }
  }

  public onObjectCreated(callback: (obj: SceneObject) => void): () => void {
    this.on('object:created', callback);
    return () => this.off('object:created', callback);
  }

  public onObjectUpdated(callback: (data: {
    id: string;
    object: SceneObject;
    changes: Partial<ObjectProps>;
  }) => void): () => void {
    this.on('object:updated', callback);
    return () => this.off('object:updated', callback);
  }

  public onObjectRemoved(callback: (data: { id: string }) => void): () => void {
    this.on('object:removed', callback);
    return () => this.off('object:removed', callback);
  }

  public onSceneLoad(callback: () => void): () => void {
    this.on('scene:load', callback);
    return () => this.off('scene:load', callback);
  }

  /**
   * Fires whenever the set of scenes, their order or their properties change.
   *
   * Every scene mutation has announced itself since scenes were added and
   * nothing listened, so the freshness of the published scene list rested on
   * each caller remembering to refresh by hand — which is a rule no new caller
   * can see. One subscriber makes the announcement mean something.
   */
  public onScenesChanged(callback: () => void): () => void {
    this.on('scenes:changed', callback);
    return () => this.off('scenes:changed', callback);
  }

  /**
   * Resizes the active scene's canvas.
   *
   * This was a no-op while stage dimensions came from project settings. Now that
   * each scene carries its own canvas, the ratio is scene state and this is
   * where it is written.
   */
  public setAspectRatio(aspectRatio: AspectRatio): void {
    this.updateScene(this.activeSceneId, { aspectRatio });
  }

  public setObjectsOrder(orderedIds: string[]): void {
    const newObjects = new Map<string, SceneObject>();
    orderedIds.forEach(id => {
      const obj = this.objects.get(id);
      if (obj) {
        newObjects.set(id, obj);
      }
    });
    this.objects.forEach((obj, id) => {
      if (!newObjects.has(id)) {
        newObjects.set(id, obj);
      }
    });
    this.objects = newObjects;
    this.emit('scene:load');
  }

  public destroy(): void {
    this.pauseAll();
    this.clearAllScenes();
  }

  /**
   * Empties every scene, announcing each object as it goes.
   *
   * Every scene, not just the active one: an object left behind in a scene
   * nobody is looking at is still the only thing keeping the viewport's shape
   * registration alive, and through it the Konva node and the decoded image or
   * video element that node was drawing — for the lifetime of the window.
   * `object:removed` is what evicts that registration, so a scene emptied
   * without it is a scene whose assets never come back.
   *
   * `destroy` has walked every scene since it was written; the load path did
   * not, and `scenes.clear()` there dropped the rest in silence. One walk now,
   * called from both.
   *
   * Over a snapshot: `remove` takes an object's descendants with it, so
   * iterating the live map would skip entries it had already deleted.
   */
  private clearAllScenes(): void {
    for (const id of [...this.sceneOrder]) {
      this.activeSceneId = id;
      for (const obj of Array.from(this.objects.values())) this.remove(obj);
      this.paths.clear();
    }
  }
}

export default Runtime;