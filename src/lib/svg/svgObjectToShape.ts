/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { ObjectProps, SceneObject } from '@/engine/Types';
import { useRuntimeStore } from '@/stores/runtimeStore';
import { useHistoryStore } from '@/stores/historyStore';
import { ConvertObjectTypeCommand } from '@/engine/commands/ConvertObjectTypeCommand';
import { BatchCommand } from '@/engine/Command';
import { getSvgIntrinsicSize, DEFAULT_SVG_SIZE } from './svgHelper';
import { svgToShapeObjectsAsync, SvgConversionError } from './svgToShape';

/**
 * Turns an `svg` scene object into an editable `shape` object in place.
 *
 * Deliberately UI-free so both the Properties panel button and the canvas /
 * scene-list context menu can call the same code path.
 *
 * The object keeps its identity: same id, layer, name, animations and stacking
 * position — only `type` and the geometry/paint props change, as one undoable
 * step. The artwork's sub-paths all land on the single shape object, which is
 * what makes the result editable with the pen tool and morphable.
 */

/** Props that only mean something while the object is an `svg`. */
const SVG_ONLY_PROPS = [
  'svgSource',
  'svgOverride',
  'svgFill',
  'svgFillOpacity',
  'svgStroke',
  'svgStrokeOpacity',
  'svgStrokeWidth',
  'src',
  // Shapes size themselves from their path bounds; a stale box would misplace
  // gradient fills and the resize handles.
  'width',
  'height',
] as const;

/** Geometry + paint keys taken from the converted artwork. */
const CONVERTED_PROPS = [
  'paths',
  'pathPoints',
  'closed',
  'activePathIndex',
  'shapePreset',
  'colorEnabled',
  'color',
  'colorOpacity',
  'stroke',
  'strokeColor',
  'strokeWidth',
  'strokeOpacity',
] as const;

export type SvgToShapeFailure =
  | 'not-svg'          // object missing, or not an svg object
  | 'no-source'        // svg object without embedded markup
  | 'unparseable'      // markup isn't a valid SVG document
  | 'no-geometry';     // parsed fine, but nothing convertible in it (e.g. only <text>/<image>)

export type SvgToShapeResult =
  | { ok: true; pathCount: number }
  | { ok: false; reason: SvgToShapeFailure; message: string };

const FAILURE_MESSAGES: Record<SvgToShapeFailure, string> = {
  'not-svg': 'Only SVG objects can be converted to shapes.',
  'no-source': 'This SVG object has no embedded markup to convert.',
  'unparseable': 'That SVG markup could not be parsed.',
  'no-geometry':
    'Nothing in that SVG could be converted — text, images and <use> references have no path geometry.',
};

/** Whether the convert action should be offered for this object. */
export function canConvertSvgObjectToShape(obj: SceneObject | null | undefined): boolean {
  return !!obj && obj.type === 'svg' && !!obj.props?.svgSource;
}

function isNonePaint(value: string | undefined): boolean {
  return !value || value.trim().toLowerCase() === 'none';
}

/** Object transform as applied by Konva: translate, then rotate, skew, scale. */
function applyObjectTransform(props: Partial<ObjectProps>, dx: number, dy: number): { x: number; y: number } {
  const scale = props.scale ?? 1;
  let x = dx * scale;
  let y = dy * scale;

  const skewX = props.skewX ? Math.tan((props.skewX * Math.PI) / 180) : 0;
  const skewY = props.skewY ? Math.tan((props.skewY * Math.PI) / 180) : 0;
  if (skewX || skewY) {
    const sx = x + skewX * y;
    const sy = y + skewY * x;
    x = sx;
    y = sy;
  }

  const rotate = props.rotate || 0;
  if (rotate) {
    const rad = (rotate * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const rx = x * cos - y * sin;
    const ry = x * sin + y * cos;
    x = rx;
    y = ry;
  }

  return { x, y };
}

/**
 * Build the `shape` props an svg object would become, without touching the scene.
 * Exported for previews/tests; the editor goes through convertSvgObjectToShape().
 *
 * The decomposition runs on the SVG import worker when one exists — a large
 * illustration is thousands of path segments, and it is exactly the kind of
 * work that used to stall the UI thread on conversion. That makes this
 * function async, and the asyncness propagates up through prepareConversion
 * to the two convert* entry points.
 */
export async function buildShapePropsFromSvgObject(
  obj: SceneObject,
): Promise<{ ok: true; props: Partial<ObjectProps>; pathCount: number } | { ok: false; reason: SvgToShapeFailure }> {
  if (!obj || obj.type !== 'svg') return { ok: false, reason: 'not-svg' };

  const source = obj.props?.svgSource;
  if (!source) return { ok: false, reason: 'no-source' };

  // The rasterized object draws into a width x height box centred on x/y.
  const intrinsic = getSvgIntrinsicSize(source);
  const width = obj.props.width || intrinsic.width || DEFAULT_SVG_SIZE;
  const height = obj.props.height || intrinsic.height || DEFAULT_SVG_SIZE;

  // Paint overrides are applied to the artwork at render time, so the shape has
  // to inherit them rather than the colours authored in the markup.
  const overrides = obj.props.svgOverride
    ? {
      fill: obj.props.svgFill,
      fillOpacity: obj.props.svgFillOpacity,
      stroke: obj.props.svgStroke,
      strokeOpacity: obj.props.svgStrokeOpacity,
      strokeWidth: obj.props.svgStrokeWidth,
    }
    : null;

  let drafts;
  try {
    drafts = await svgToShapeObjectsAsync(source, {
      width,
      height,
      // Top-left of the artwork box in canvas space.
      x: (obj.props.x || 0) - width / 2,
      y: (obj.props.y || 0) - height / 2,
      // One object in, one object out — sub-paths keep the artwork in one piece.
      merge: true,
      fallbackFill: overrides?.fill || obj.props.color || '#3b82f6',
    });
  } catch (error) {
    if (error instanceof SvgConversionError) return { ok: false, reason: 'unparseable' };
    throw error;
  }

  const draft = drafts[0];
  if (!draft || !draft.props.paths?.length) return { ok: false, reason: 'no-geometry' };

  const converted: Partial<ObjectProps> = {};
  for (const key of CONVERTED_PROPS) {
    (converted as Record<keyof ObjectProps, unknown>)[key] = draft.props[key];
  }

  if (overrides) {
    // applyPaintOverrides() repaints every element that isn't explicitly painted
    // `none`, so an override stroke shows up even on artwork that authored no
    // stroke at all — the shape's stroke follows what was on screen, not what
    // the markup said.
    const overridesFill = overrides.fill !== undefined && !isNonePaint(overrides.fill);
    const overridesStroke = overrides.stroke !== undefined && !isNonePaint(overrides.stroke);

    if (overridesFill && converted.colorEnabled) converted.color = overrides.fill;
    if (overrides.fillOpacity !== undefined) converted.colorOpacity = overrides.fillOpacity;
    if (overridesStroke) {
      converted.stroke = true;
      converted.strokeColor = overrides.stroke;
    }
    if (overrides.strokeOpacity !== undefined) converted.strokeOpacity = overrides.strokeOpacity;
    if (overrides.strokeWidth !== undefined) converted.strokeWidth = overrides.strokeWidth;
  }

  // The svg object pivots on the centre of its box; the shape pivots on the
  // centre of its path bounds. Move the origin by the same transform the object
  // already applies so rotated/scaled artwork doesn't jump on conversion.
  const offset = applyObjectTransform(obj.props, (draft.props.x || 0) - (obj.props.x || 0), (draft.props.y || 0) - (obj.props.y || 0));
  converted.x = (obj.props.x || 0) + offset.x;
  converted.y = (obj.props.y || 0) + offset.y;

  // Markup-level opacity was baked into the raster before the object's own
  // opacity was applied, so the two multiply.
  const artworkOpacity = draft.props.opacity ?? 1;
  if (artworkOpacity !== 1) converted.opacity = (obj.props.opacity ?? 1) * artworkOpacity;

  for (const key of SVG_ONLY_PROPS) {
    converted[key] = undefined;
  }

  return { ok: true, props: converted, pathCount: draft.props.paths.length };
}

interface PreparedConversion {
  cmd: ConvertObjectTypeCommand | null;
  result: SvgToShapeResult;
}

function failed(reason: SvgToShapeFailure): PreparedConversion {
  return { cmd: null, result: { ok: false, reason, message: FAILURE_MESSAGES[reason] } };
}

/** Prepare the undoable command for one object, or report why it can't be built. */
async function prepareConversion(objectId: string): Promise<PreparedConversion> {
  const { runtime } = useRuntimeStore.getState();
  const obj = runtime?.getObject(objectId);
  if (!obj) return failed('not-svg');

  const built = await buildShapePropsFromSvgObject(obj);
  if (!built.ok) return failed(built.reason);

  // Snapshot exactly the keys the conversion touches, so undo puts the artwork
  // back byte for byte.
  const prevProps: Partial<ObjectProps> = {};
  for (const key of Object.keys(built.props) as (keyof ObjectProps)[]) {
    (prevProps as Record<keyof ObjectProps, unknown>)[key] = obj.props[key];
  }

  return {
    cmd: new ConvertObjectTypeCommand(objectId, obj.type, prevProps, 'shape', built.props),
    result: { ok: true, pathCount: built.pathCount },
  };
}

/**
 * Convert the given svg object into a shape object, as a single undo step.
 * Returns why it failed instead of showing anything — callers decide how to
 * report it (dialog, toast, silence).
 */
export async function convertSvgObjectToShape(objectId: string): Promise<SvgToShapeResult> {
  const { cmd, result } = await prepareConversion(objectId);
  if (cmd) useHistoryStore.getState().executeCommand(cmd);
  return result;
}

/**
 * Convert every svg object among the given ids as one undo step; ids that
 * aren't convertible svg objects are skipped. The conversions run off the UI
 * thread and land as one BatchCommand, so the whole batch undoes together.
 */
export async function convertSvgObjectsToShapes(objectIds: string[]): Promise<SvgToShapeResult[]> {
  const { runtime } = useRuntimeStore.getState();
  if (!runtime) return [];

  const convertible = objectIds.filter(id => canConvertSvgObjectToShape(runtime.getObject(id)));
  if (convertible.length === 0) return [];
  if (convertible.length === 1) return [await convertSvgObjectToShape(convertible[0])];

  const prepared = await Promise.all(convertible.map(prepareConversion));
  const commands = prepared
    .map(p => p.cmd)
    .filter((cmd): cmd is ConvertObjectTypeCommand => cmd !== null);
  if (commands.length > 0) {
    useHistoryStore.getState().executeCommand(
      new BatchCommand(`Convert ${commands.length} SVGs to shapes`, commands),
    );
  }
  return prepared.map(p => p.result);
}
