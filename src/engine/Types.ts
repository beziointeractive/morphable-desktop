/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { EasingName, EasingPoints, AspectRatio } from '@/lib/core/constants';

/**
 * Every object type the engine can hold.
 *
 * This array is the single source of truth and `ObjectType` is derived from it.
 * The indirection exists because a TypeScript union is erased at compile time,
 * so anything that has to check a type at runtime — the project file validator
 * most importantly — would otherwise need its own copy of the list, and a copy
 * drifts. Adding a type here updates the compile-time type and the runtime
 * check together.
 */
export const OBJECT_TYPES = [
  'box',
  'circle',
  'text',
  'image',
  'svg',
  'video',
  'audio',
  'shape',
  'group',
] as const;

export type ObjectType = typeof OBJECT_TYPES[number];

/** Fill styles a shape can use. */
export type GradientType = 'solid' | 'linear' | 'radial';

/**
 * Blend modes offered by the appearance panel; 'normal' renders as canvas
 * 'source-over'.
 *
 * Array first and union derived, as with `OBJECT_TYPES`: the panel builds its
 * dropdown from this list, and a hand-written second copy of twelve members is
 * exactly the kind that loses one.
 */
export const BLEND_MODES = [
  'normal',
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  'color-dodge',
  'color-burn',
  'hard-light',
  'soft-light',
  'difference',
  'exclusion',
] as const;

export type BlendMode = typeof BLEND_MODES[number];

/**
 * The five vocabularies a text animation is authored from.
 *
 * Arrays first and unions derived, for the reason given above `OBJECT_TYPES`:
 * the property panel builds its dropdowns from these lists and the spec
 * normaliser checks against them, so a hand-written second copy would drift.
 */
export const TEXT_ANIM_MODES = ['in', 'out'] as const;
/**
 * Named `KINDS` rather than `TYPES` because `Animation.type` already means the
 * kind of animation. The control is still labelled "Type" in the panel.
 */
export const TEXT_ANIM_KINDS = ['bounce', 'typewriter', 'snapping', 'mix'] as const;
export const TEXT_ANIM_RESOLUTIONS = ['character', 'word', 'line', 'all'] as const;
export const TEXT_ANIM_DIRECTIONS = ['up', 'down', 'left', 'right'] as const;
export const TEXT_ANIM_ORDERS = ['beginning', 'end'] as const;

export type TextAnimMode = typeof TEXT_ANIM_MODES[number];
export type TextAnimKind = typeof TEXT_ANIM_KINDS[number];
export type TextAnimResolution = typeof TEXT_ANIM_RESOLUTIONS[number];
export type TextAnimDirection = typeof TEXT_ANIM_DIRECTIONS[number];
export type TextAnimOrder = typeof TEXT_ANIM_ORDERS[number];

/**
 * What the user authored for one text animation.
 *
 * Timing — delay, duration, easing — stays on the `Animation`, because it is the
 * same timing every other animation type uses and the timeline edits it there.
 *
 * Every field is required. The renderer reads the spec straight through with no
 * fallbacks of its own, so a half-filled spec would surface as NaN geometry
 * rather than as a default; `normaliseTextAnimSpec` is the one place a partial
 * becomes a whole one. Percentages are stored as 0-100 rather than 0-1: every
 * one of them is authored on a % slider and read back into the same slider, so
 * converting at both ends buys nothing and loses precision twice.
 */
export interface TextAnimSpec {
  mode: TextAnimMode;
  kind: TextAnimKind;
  resolution: TextAnimResolution;
  /** Travel distance as a % of the object's height (up/down) or width (left/right). */
  offset: number;
  direction: TextAnimDirection;
  /**
   * Extra travel, added to the direction offset rather than replacing it, so a
   * unit can come in diagonally or from somewhere off the offset's axis.
   *
   * X is a % of the object's width and Y of its height — the same reference
   * `offset` uses, so the two read on one scale and survive a change of font
   * size. Travel, which is why `typewriter` ignores it exactly as it already
   * ignores direction and offset.
   */
  positionX: number;
  positionY: number;
  /** Multiplier a unit settles *from*: 2 starts at twice size and shrinks to 1. */
  scale: number;
  /** Degrees a unit settles *from*: 45 starts turned and rotates upright. */
  rotation: number;
  /**
   * How much of the kind's overshoot the size and angle pick up, as a %.
   *
   * 100 lets them spring past their target and back with the rest of the
   * animation; 0 settles them straight onto it. Inert unless `scale` or
   * `rotation` is set, since it only shapes those two.
   */
  elasticity: number;
  order: TextAnimOrder;
  /** 0 moves every unit together; 100 finishes each unit before the next starts. */
  stagger: number;
  /**
   * How the `bounce` kind's spring behaves, per unit. Read by `mix` too, since
   * that blends the bounce in; ignored by the other two kinds.
   *
   * Frequency is a whole count of oscillations, not a percentage — see
   * BOUNCE_MIN_FREQUENCY for why it cannot be fractional.
   */
  bounceFrequency: number;
  bounceAmplitude: number;
  bounceDecay: number;
  /**
   * A colour a unit settles *from*, the way `scale` and `rotation` are.
   *
   * It resolves against the text object's own fill rather than against a second
   * stored colour: the target is whatever the object is painted, so recolouring
   * the text does not leave every animation on it pointing at the old value.
   * Off by default — absent means the object's fill is used throughout, which is
   * what every animation authored before this did.
   */
  colorEnabled: boolean;
  color: string;
  /** How much of that colour shows at the start, 0-100. */
  colorOpacity: number;
  /**
   * How long the colour stays on before it fades to the object's own.
   *
   * 0 settles it with the pose — each unit loses its colour as it arrives,
   * which is what every animation authored before this did. Above that the fade
   * runs to the end of the animation, so a unit lands in place and goes on
   * shedding its colour long after it has stopped moving.
   *
   * The value is also the paint's own stagger, kept apart from the animation's
   * on purpose: at `resolution: 'word'` the first word should be on its way to
   * the final colour before the second has entered, and tying that to `stagger`
   * meant buying the effect by slowing the entrance down to get it.
   */
  colorTransition: number;
  /**
   * A drop shadow a unit settles *from*, on the same curve as the colour.
   *
   * Settles onto the object's own shadow, so it lifts away to nothing on text
   * that carries none and lands exactly on one that does.
   */
  shadow: boolean;
  shadowColor: string;
  shadowOpacity: number;
  /** Pixels, in the object's own units — scaled to the device when drawn. */
  shadowBlur: number;
  shadowOffsetX: number;
  shadowOffsetY: number;
  /** As `colorTransition`, and separate from it: the two can settle apart. */
  shadowTransition: number;
  fade: boolean;
  fadeIntensity: number;
  motionBlur: boolean;
  motionBlurIntensity: number;
}

/**
 * One text animation as it stands on the frame being drawn.
 *
 * Carries linear progress and the easing by *name* rather than as a function.
 * The renderer has to resample the curve either side of the current instant to
 * derive motion-blur speed, and it has to do that in each unit's own local time,
 * which only exists once the unit count is known — and the unit count is a
 * layout fact the engine does not have. Names and numbers only, so the payload
 * never carries a closure onto a Konva node attribute.
 */
export interface ActiveTextAnimation {
  animId: string;
  spec: TextAnimSpec;
  /** Linear progress through the animation's span, 0..1. Easing is applied per unit. */
  progress: number;
  durationMs: number;
  easingName?: EasingName;
  customEasing?: EasingPoints;
}

export interface ShapePoint {
  id?: string;
  x: number;
  y: number;
  cp1?: { x: number; y: number }; // Relative offset of incoming control point
  cp2?: { x: number; y: number }; // Relative offset of outgoing control point
}

export interface ShapePath {
  id: string;
  name?: string;
  pathPoints: ShapePoint[];
  closed?: boolean;
}

export interface ObjectProps {
  name?: string;
  /**
   * The id of the group object this object sits inside, or absent at the root.
   *
   * A reader must treat a `groupId` that names a missing object, or one that
   * names an object which is not a group, as absent. That tolerance is what
   * lets a project authored by an older build — where this was a bare tag
   * rather than an object reference — open as a flat scene instead of failing,
   * and what keeps a hand-edited file from taking the editor down with it.
   */
  groupId?: string;
  x: number;
  y: number;
  size?: number;
  width?: number;
  height?: number;
  color?: string;
  bgColor?: string;
  opacity?: number;
  scale?: number;
  rotate?: number;
  // Shape-specific
  pathPoints?: ShapePoint[];
  closed?: boolean;
  paths?: ShapePath[];
  activePathIndex?: number;
  isDrawing?: boolean;
  // Text-specific
  text?: string;
  fontSize?: number;
  fontFamily?: string;
  fontWeight?: string | number;
  textAlign?: 'left' | 'center' | 'right';
  verticalAlign?: 'top' | 'middle' | 'bottom';
  autoResize?: 'horizontal' | 'vertical' | 'both' | 'none';
  letterSpacing?: number;
  textTransform?: 'none' | 'uppercase' | 'lowercase' | 'capitalize';
  textColor?: string;
  lineHeight?: number;
  /**
   * The text animations standing on this frame, in delay order.
   *
   * Frame-only, unlike everything else here: the engine writes it on every
   * evaluation and nothing ever authors it. Chaining is why it is a list — an
   * entrance and an exit on one object both have to reach the renderer, and the
   * single scalar this replaced could only carry one of them.
   */
  textAnimations?: ActiveTextAnimation[];
  /**
   * How far this frame's motion blur smears the whole object, and which way.
   *
   * Frame-only in the same way `textAnimations` is: the engine derives it from
   * the move animations standing on the frame and nothing ever authors it. In
   * the object's parent-space pixels, pointing along the direction of travel —
   * the copies trail the negative of it. Absent means the object is drawn
   * crisp, which is every object that is not moving under a blurred move.
   */
  motionSmear?: Point;
  videoFreezeTime?: number; // used by videoFreeze animation: the video timestamp to freeze at
  // Appearance
  colorEnabled?: boolean;
  colorOpacity?: number;
  gradientType?: GradientType;
  gradientColor1?: string;
  gradientColor2?: string;
  /**
   * Opacity of each gradient stop, 0-1.
   *
   * Absent falls back to the fill-wide `colorOpacity`, which is the only
   * number a gradient authored before this had: reading a missing stop opacity
   * as fully opaque would brighten every such fill the moment it was opened.
   */
  gradientColor1Opacity?: number;
  gradientColor2Opacity?: number;
  gradientStart?: { x: number; y: number };
  gradientEnd?: { x: number; y: number };
  radialRadius?: number;
  stroke?: boolean;
  strokeColor?: string;
  strokeWidth?: number;
  strokeOpacity?: number;
  shadow?: boolean;
  shadowColor?: string;
  shadowBlur?: number;
  shadowOffsetX?: number;
  shadowOffsetY?: number;
  /** How much of the shadow shows, 0-1. Absent is fully opaque. */
  shadowOpacity?: number;
  skewX?: number;
  skewY?: number;
  /**
   * Tilt about the object's own horizontal axis, in degrees. Absent is none.
   *
   * X and Y are the two turns a 2D transform cannot express. Z is deliberately
   * not here: that is `rotate` above, which the transformer's rotate handle and
   * the `rotate` animation already write, and a second Z would be a second
   * answer to a question that has one.
   */
  rotateX?: number;
  /** Tilt about the object's own vertical axis, in degrees. Absent is none. */
  rotateY?: number;
  /**
   * Eye-to-plane distance, in the object's own units.
   *
   * Smaller is a wider lens: the near edge of a tilted object grows and the far
   * edge shrinks. Absent means `DEFAULT_PERSPECTIVE`.
   */
  perspective?: number;
  /**
   * Whether this object is in 3D at all.
   *
   * Stored rather than held in the editor, because neither thing it has to do
   * can be derived. The panel has to come back in 3D when a project is
   * reopened; and 3D has to be switchable on *before* anything is turned, which
   * a "3D is on when an angle is non-zero" rule cannot say. It gates the
   * renderer too, so switching it off returns the object to flat and keeps the
   * angles for when it is switched back on — an object drawn tilted with no
   * visible control admitting it is the worse of the two.
   */
  perspectiveEnabled?: boolean;
  /**
   * The point this object turns and grows about.
   *
   * Two jobs, and they are the same idea seen twice. With 3D on it is where the
   * tilt turns, and so where its vanishing point sits — the pivot is a fixed
   * point of the map by construction, so nothing has to be held still after the
   * fact; the chosen point simply does not move. Flat, it is what a new
   * animation's own anchor starts from, so a pivot can be placed and looked at
   * before there is any animation to attach it to.
   *
   * On the object rather than only on an animation because both of those need it
   * before an animation exists: an angle typed into the panel has none to read
   * from, and a pivot nobody can see until they open another tab is a pivot
   * chosen blind.
   *
   * Absent is the object's own origin, which is its centre for every type but a
   * path shape — the same distinction `Animation.anchor` documents below.
   */
  anchor?: AnchorPoint;
  /**
   * The name this carried while it belonged only to the 3D tilt.
   *
   * Read as a fallback and never written, so a project saved before the anchor
   * became an object-wide idea keeps the point it was given. Nothing else looks
   * at it — see `objectAnchor`, which is the one place the two are reconciled.
   */
  perspectiveAnchor?: AnchorPoint;
  blendMode?: BlendMode;
  cornerRadius?: number;
  shapePreset?: string;
  blur?: number;
  blurEnabled?: boolean;
  backdropBlur?: number;
  backdropBlurEnabled?: boolean;
  bgBlur?: number;
  bgBlurEnabled?: boolean;
  backgroundBlur?: number;
  backgroundBlurEnabled?: boolean;
  mask?: boolean;
  // SVG-specific
  svgSource?: string; // raw SVG markup, embedded so projects stay self-contained
  // Paint overrides applied to the artwork itself — distinct from stroke/strokeColor
  // below, which draw a border around the object's bounding box.
  svgOverride?: boolean; // false/undefined renders the artwork exactly as authored
  svgFill?: string;
  svgFillOpacity?: number; // 0..1
  svgStroke?: string;
  svgStrokeOpacity?: number; // 0..1
  svgStrokeWidth?: number; // user-space units
  // Media-specific
  src?: string;
  autoplay?: boolean;
  loop?: boolean;
  volume?: number;
  muted?: boolean;
  duration?: number; // media duration in seconds
  mediaDelay?: number; // delay in secs before media is played
  mediaStopAt?: number; // timestamp in secs for when to stop media playback
  mediaStartOffset?: number; // offset in secs into the media file where playback starts
  audioDelay?: number; // legacy alias for mediaDelay
  audioStopAt?: number; // legacy alias for mediaStopAt
  /**
   * The point a group rotates and scales about, in its own child coordinates.
   *
   * Held apart from `x`/`y` so a group can move without its pivot drifting.
   * When the two coincide the group's transform is exactly the identity, which
   * is how a newly created group leaves its members rendering untouched.
   * Meaningless on anything that is not a group.
   */
  pivotX?: number;
  pivotY?: number;
  /**
   * Per-axis scale, for groups only.
   *
   * Everything else scales uniformly through `scale`, which is a single number
   * and cannot express the stretch a transformer's side handle produces. A
   * group is the one object with no intrinsic geometry to bake that stretch
   * into, so it carries the two factors instead.
   */
  scaleX?: number;
  scaleY?: number;
  // Metadata
  locked?: boolean;
  visible?: boolean;
  display?: boolean;
  /**
   * @deprecated A group's name now lives on the group object's own `name`.
   * Retained so projects written by an older build still carry their group
   * names through the load-time migration that gives them real group objects.
   */
  groupName?: string;
}

export interface SceneObject {
  id: string;
  type: ObjectType;
  props: ObjectProps;
  baseProps?: ObjectProps;
}

export type EasingFunction = (t: number) => number;

/**
 * Where a transform animation pivots.
 *
 * Ordered as the picker presents them — centre first, then clockwise from the
 * top-left corner. The array is the single source of truth and `AnchorPoint` is
 * derived from it, for the same reason `OBJECT_TYPES` is: the dropdown and the
 * type would otherwise be two copies of one list, and a copy drifts.
 */
export const ANCHOR_POINTS = [
  'center',
  'top-left',
  'top',
  'top-right',
  'right',
  'bottom-right',
  'bottom',
  'bottom-left',
  'left',
] as const;

export type AnchorPoint = typeof ANCHOR_POINTS[number];

/**
 * How the engine learns an object's rendered size.
 *
 * Text measures itself through Konva, which the engine cannot reach: it holds
 * no Konva import and its tests run without a DOM. So the measurement is
 * injected by the layer that does have one, and the engine falls back to the
 * object's declared size when nothing was injected.
 */
export type SizeMeasure = (
  type: ObjectType,
  props: Partial<ObjectProps>,
) => { width: number; height: number };

export type TAnimationType =
  | 'direct'
  | 'waypoints'
  | 'bezier'
  | 'text'
  | 'videoFreeze'
  | 'scale'
  | 'rotate'
  | 'move'
  | 'opacity'
  | 'color'
  | 'shadow'
  | 'visibility'
  | 'resize'
  | 'cornerRadius'
  | 'stroke'
  | 'skew'
  | 'rotate3d'
  | 'volume'
  | 'blur'
  | 'backgroundBlur'
  | 'backdropBlur'
  | 'morph';

export enum AnimationType {
  Direct = 'direct',
  Waypoints = 'waypoints',
  Bezier = 'bezier',
  Text = 'text',
  VideoFreeze = 'videoFreeze',
  Scale = 'scale',
  Rotate = 'rotate',
  Move = 'move',
  Opacity = 'opacity',
  Color = 'color',
  Shadow = 'shadow',
  Visibility = 'visibility',
  Resize = 'resize',
  CornerRadius = 'cornerRadius',
  Stroke = 'stroke',
  Skew = 'skew',
  /** The 3D tilt. Z is `Rotate` above: it is the node's own rotation. */
  Rotate3D = 'rotate3d',
  Volume = 'volume',
  Blur = 'blur',
  BackgroundBlur = 'backgroundBlur',
  BackdropBlur = 'backdropBlur',
  Morph = 'morph',
}

/**
 * How a move orients the object travelling it.
 *
 * Lives on the animation rather than inside `ObjectPathSpec`: every movement
 * type describes a path with a direction, so turning the object to face the way
 * it is going is a property of the move, not of the shape one kind of move
 * happens to borrow its geometry from.
 */
export const PATH_ORIENTATIONS = ['global', 'local'] as const;

export type PathOrientation = typeof PATH_ORIENTATIONS[number];

/**
 * A move animation that follows a sub-path of another shape object.
 *
 * A reference rather than a copy of the geometry, so the guide shape stays
 * editable and every animation pointing at it follows. Both ids are stable —
 * a `ShapePath.id` survives adding and deleting sibling sub-paths, which an
 * index into `paths` would not.
 */
export interface ObjectPathSpec {
  /** Id of the shape object whose outline is followed. */
  shapeId: string;
  /** `ShapePath.id` of the sub-path within that shape. */
  pathId: string;
  /**
   * How much path the duration covers. 1 walks it exactly once; 2 walks it in
   * half the time and then laps a closed path or holds at the end of an open
   * one; a half covers half the path and stops there.
   *
   * Duration still owns the length of the bar on the timeline — this owns how
   * much path fits inside it.
   */
  speed: number;
  /**
   * How much the shape of the path shapes the pace, as a %.
   *
   * Zero is an even walk. Above that the object is held back through tight
   * bends and makes the time up on the straights, and it accelerates away from
   * the first point and decelerates into the last.
   */
  momentum: number;
}

export interface AnimationConfig {
  obj: SceneObject;
  type?: string;
  /** What the user called it. Absent falls back to the derived label. */
  name?: string;
  /** Which lane of the track it sits on; absent is packed by timing. */
  lane?: number;
  from?: Partial<ObjectProps>;
  to?: Partial<ObjectProps>;
  hasCustomFrom?: boolean;
  /** Where a transform animation pivots. Absent means the object's own origin. */
  anchor?: AnchorPoint;
  delay?: number;
  duration: number;
  easing?: EasingFunction;
  easingName?: EasingName;
  customEasing?: [number, number, number, number];
  path?: PathFunction;
  bezier?: BezierPoints;
  waypoints?: Point[];
  pathRef?: string;
  objectPath?: ObjectPathSpec;
  /** Absent means `global`: the object keeps the angle it was drawn with. */
  orientation?: PathOrientation;
  motionBlur?: boolean;
  motionBlurIntensity?: number;
  textAnim?: TextAnimSpec;
  onComplete?: () => void;
}

export interface Animation {
  id: string;
  objId: string;
  type?: string;
  /**
   * What the user renamed this animation to, if they did.
   *
   * Absent means the animation is known by its type — "Move", "Background
   * Blur" — which is what every label falls back to. An object routinely
   * carries several animations of one type, and a name is the only thing that
   * tells two of them apart in a card header or on a timeline bar.
   */
  name?: string;
  /**
   * Which lane of its object's track this sits on.
   *
   * Absent means the lane is worked out from timing, as it always was: the
   * packer drops the clip into the first lane free when it starts, and closes
   * the lane again when nothing needs it. A number is a lane the user put it on
   * by hand, and it holds even once the clips it was avoiding have moved away.
   */
  lane?: number;
  from: Partial<ObjectProps>;
  to: Partial<ObjectProps>;
  hasCustomFrom?: boolean;
  /**
   * Where this animation's transform pivots.
   *
   * Absent, rather than `'center'`, is what means "as before". The two are the
   * same thing for every centre-origin object, but a shape's drawing origin is
   * only approximately its geometric centre, so an explicit `'center'` there is
   * a real choice and has to stay distinguishable from never having chosen.
   *
   * On a travelling animation — a move and the compound movements — the anchor
   * instead names the point that rides the path: from the path's first frame
   * the chosen corner sits where the centre used to go, and it lands on the
   * authored target when the movement ends.
   */
  anchor?: AnchorPoint;
  delay: number;
  duration: number;
  easing: EasingFunction;
  easingName?: EasingName;
  customEasing?: [number, number, number, number];
  onComplete?: () => void;
  done: boolean;
  paused: boolean;
  // Path-based
  path?: PathFunction;
  bezier?: BezierPoints;
  waypoints?: Point[];
  pathRef?: string;
  /** Set by the `move` movement type that rides another shape's sub-path. */
  objectPath?: ObjectPathSpec;
  /**
   * Whether this move turns the object to face the way it is travelling.
   *
   * Absent means `global`, so every animation authored before this keeps the
   * angle it was drawn with. `local` adds the heading to the rotation the
   * object carries in, which is what lets an arrow authored at 45 degrees
   * stay 45 degrees off its direction of travel.
   */
  orientation?: PathOrientation;
  /**
   * Whether this move smears the object along its direction of travel.
   *
   * Absent is off, so every animation authored before this draws exactly as it
   * did. The two fields mirror the ones a text animation's spec carries, and
   * feed the same shutter — a move and a text entrance travelling at one speed
   * smear by one amount.
   */
  motionBlur?: boolean;
  /** How hard, 0-100. Read only while `motionBlur` is on. */
  motionBlurIntensity?: number;
  textAnim?: TextAnimSpec;
  initialProps?: Partial<ObjectProps>;
}

/**
 * An animation as a project file stores it.
 *
 * The three functions cannot survive JSON. The five clock fields could, but they
 * measure a playback against a clock that stops existing when the process does,
 * and the restore resets every one of them — so storing them only ever wrote
 * noise. `sceneSerialize.ts` is where the rule is applied.
 */
export type SerializableAnimation = Omit<
  Animation,
  'easing' | 'onComplete' | 'path' | 'done' | 'paused'
>;

export type PathType = 'bezier' | 'waypoints' | 'function';

export interface Point {
  x: number;
  y: number;
}

export type BezierPoints = [Point, Point, Point, Point];

export type PathFunction = (t: number) => Partial<ObjectProps>;

export interface PathObject {
  type: PathType;
  data: BezierPoints | Point[] | PathFunction;
}

/**
 * One scene's contents.
 *
 * This is what a whole project used to be: every object, path and animation
 * belonged to one implicit scene at the document root. A document now holds
 * several of these, so the payload has a name of its own.
 *
 * Stacking order is the order of `objects`. There is no separate index: a scene
 * once carried a `layers` list and every object a `layer` number, and neither
 * ever reached the renderer — paint order has always been this record's order,
 * read through `buildSceneTree`.
 */
export interface SceneState {
  objects: Record<string, {
    id: string;
    type: ObjectType;
    props: ObjectProps;
    /**
     * The object's authored values, before any animation is applied.
     *
     * `props` holds whatever the playhead was showing when the project was
     * saved, so it cannot stand in for this. Files written before this field
     * existed have no baseline to restore and fall back to `props`.
     */
    baseProps?: ObjectProps;
  }>;
  paths: Record<string, PathObject>;
  animations: SerializableAnimation[]
}

/**
 * A scene's identity, canvas and placement — everything about a scene that is
 * not its contents.
 *
 * Kept separate from `SceneState` because this is what the editor needs to list,
 * name and lay out scenes without loading what is inside them.
 */
export interface SceneMeta {
  id: string;
  name: string;
  /** Position of the canvas' top-left corner in the shared workspace. */
  x: number;
  y: number;
  /** Timeline length in milliseconds. */
  duration: number;
  /** This canvas' dimensions, resolved through `ASPECT_RATIOS`. */
  aspectRatio: AspectRatio;
}

/**
 * Everything that decides where one object sits: its authored position, and
 * every positional target its animations drive it toward.
 *
 * Captured so a move can be reversed by restoring what it overwrote rather than
 * by translating back — the two are not the same in binary floating point, and
 * a position that drifts on every undo is a fault that only shows up late.
 */
export interface PositionSnapshot {
  objId: string;
  /** Authored values of every property the gesture touched. */
  props: Partial<ObjectProps>;
  animations: Array<{
    id: string;
    to?: Partial<ObjectProps>;
    /** Only for an authored `from`; a derived one is rebuilt from the baseline. */
    from?: Partial<ObjectProps>;
    waypoints?: Point[];
    bezier?: BezierPoints;
  }>;
}

/**
 * One property's share of a canvas gesture.
 *
 * Expressed as a change rather than a destination, because a destination read
 * off the canvas is a frame of animation and writing it to the document is the
 * bug this exists to prevent. Positions and angles accumulate by addition;
 * sizes by a ratio, so that a motion keeps its proportions when the object it
 * belongs to is resized.
 */
export interface TransformOp {
  key: keyof ObjectProps;
  delta?: number;
  factor?: number;
}

/** A scene as it is written to disk: what it is, and what is in it. */
export type SerializedScene = SceneMeta & SceneState;

/**
 * The whole document.
 *
 * `scenes` is ordered because the order is user-facing — it is the order scenes
 * are listed and laid out in. `activeSceneId` is editor state rather than
 * document state in spirit, but it is saved so that reopening a project returns
 * to the scene the user left.
 */
export interface RuntimeState {
  scenes: SerializedScene[];
  activeSceneId: string;
  metadata?: {
    created: string;
    modified: string;
    version: string;
  };
}

/**
 * The formats the export window offers.
 *
 * Every member has to be producible end to end — a selector entry, an encoder
 * configuration and a container. The union previously carried 'gif' and
 * 'image-sequence', which no part of the pipeline implemented, so choosing one
 * would have fallen through to a stream-copy and failed inside FFmpeg.
 */
export type ExportFormat = 'mp4' | 'webm' | 'mov';

export interface ExportSettings {
  format: ExportFormat;
  fps: number;
  width: number;
  height: number;
  quality: number;
  outputPath: string;
  startFrame?: number;
  endFrame?: number;
  backgroundColor?: string;
  includeAudio?: boolean;
  aspectRatio?: AspectRatio;
  totalDuration?: number;
}

export interface ExportProgress {
  status: 'idle' | 'rendering' | 'encoding' | 'complete' | 'error' | 'cancelling' | 'cancelled';
  currentFrame: number;
  totalFrames: number;
  progress: number;
  message?: string;
  outputPath?: string;
}

export type DialogType = 'info' | 'warning' | 'error';

/** How a dialog button is drawn — which of the answers is the safe one. */
export type DialogChoiceTone = 'default' | 'primary' | 'destructive';

/** One button a dialog offers, and the answer pressing it sends back. */
export interface DialogChoice {
  /** Reported to whoever asked. */
  id: string;
  label: string;
  tone?: DialogChoiceTone;
}

/** Where a dialog sends its answer: a window, and an event only it listens on. */
export interface DialogReplyTo {
  window: string;
  event: string;
}

export interface DialogPayload {
  message: string;
  type?: DialogType;
  /**
   * Buttons to offer in place of the bare OK.
   *
   * A dialog with choices is a question rather than a notice, so it is drawn
   * with the last one leading — the safe answer sits where the OK would have
   * been, under the hand that is already going there.
   */
  choices?: DialogChoice[];
  /**
   * Set when something is waiting on the answer.
   *
   * The dialog replies exactly once, and it replies even when it is dismissed
   * without a choice: an asker that blocks on this — the editor holds its
   * window open — would otherwise wait forever on a closed dialog.
   */
  replyTo?: DialogReplyTo;
}
