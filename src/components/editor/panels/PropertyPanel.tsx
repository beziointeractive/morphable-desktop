/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Minus, Plus, Settings2, Shapes } from 'lucide-react';
import { Panel, PanelBadge, PanelContent } from '@/components/ui/panel';
import { useIsPanelActive } from '@/components/dock/useDockPanel';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import { useRuntimeStore } from '@/stores/runtimeStore';
import { useEditorStore } from '@/stores/editorStore';
import { useHistoryStore } from '@/stores/historyStore';
import { UpdatePropertyCommand, UpdateMultiplePropertiesCommand, type CommandOptions } from '@/engine/commands/UpdatePropertyCommand';
import type { ObjectProps, AnimationConfig, TAnimationType, Animation, BezierPoints } from '@/engine/Types';
import { DEFAULT_CUSTOM_EASING, EasingName, STAGING_MORPH_ID } from '@/lib/core/constants';
import { getShapePaths } from '@/lib/shape/shape';
import { getShapeStateAfterMorphs } from '@/lib/shape/morphHelper';
import { canConvertSvgObjectToShape, convertSvgObjectToShape } from '@/lib/svg/svgObjectToShape';
import { showDialogWindow } from '@/lib/platform/tauri';
import { getObjectSizeFromProps } from '@/lib/spatial/objectSize';
import { getActiveBackdropBlur } from '@/lib/core/blurHelper';
import { roundNum, buildWaypoints, EasingControl } from './propertyHelper';
import { ALL_ANIM_TYPES, animTypesOfferedTo, isAnimTypeAvailableTo, stagesInitialValue } from '@/lib/animation/animCompatibility';
import { unsetValue } from '@/lib/core/propertyDescriptors';
import { narrowFrom, stagedTargetChanges } from '@/lib/interaction/stagedTarget';
import { canMask } from '@/lib/scene/sceneTree';
import { AnimationList } from './AnimationList';
import { DEFAULT_PROPERTY_ANIM_PROPS, type PropertyAnimProps } from '../property/animationDefaults';
import { resolveFillStop, resolveGradientEndOpacity, resolveGradientEndPoint, resolveGradientStartOpacity, resolveGradientStartPoint } from '@/lib/core/colorHelper';
import { DISCRETE_EDIT, type ObjectPropValue } from '../property/types';
import { AudioSection } from '../property/AudioSection';
import { TransformSection } from '../property/TransformSection';
import { ShapePathsSection } from '../property/ShapePathsSection';
import { FillSection } from '../property/FillSection';
import { SvgAttributesSection } from '../property/SvgAttributesSection';
import { TextSection } from '../property/TextSection';
import { BlendModeSection } from '../property/BlendModeSection';
import { BlurSection } from '../property/BlurSection';
import { MediaSection } from '../property/MediaSection';
import { StrokeSection } from '../property/StrokeSection';
import { ShadowSection } from '../property/ShadowSection';
import { MaskSection } from '../property/MaskSection';
import { AnimationTypeSelect } from '../property/AnimationTypeSelect';
import { AnimationTimingFields } from '../property/AnimationTimingFields';
import { AnimationPathFields } from '../property/AnimationPathFields';
import { isPathAnimType } from '@/lib/animation/pathAnimTypes';
import { AnchorSelect } from '../property/AnchorSelect';
import { TextAnimationFields } from '../property/TextAnimationFields';
import { useEditContextProps } from '@/hooks/useEditContext';
import { buildTextAnimationParts } from '@/lib/text/textAnimSpec';
import { isAnchorable } from '@/lib/spatial/anchorPoint';
import { toCubic } from '@/lib/animation/pathInterpolation';
import { AnimationTargetFields } from '../property/AnimationTargetFields';
import { DEFAULT_PERSPECTIVE } from '@/lib/spatial/perspective3d';
import { objectAnchor } from '@/lib/spatial/anchorPoint';

/** Which of the inspector's two tabs this instance is rendering. */
export type PropertyPanelMode = 'properties' | 'animate';

function PropertyPanelBody({ mode }: { mode: PropertyPanelMode }) {
  // Per field rather than the whole store. The panel legitimately re-renders
  // when the selected object's props change — it displays them — but an
  // unselectored subscription also woke it for scene switches, playback state
  // and every other store write.
  const runtime = useRuntimeStore(s => s.runtime);
  const selectedObject = useRuntimeStore(s => s.selectedObject);
  const objects = useRuntimeStore(s => s.objects);
  const animations = useRuntimeStore(s => s.animations);
  const addAnimations = useRuntimeStore(s => s.addAnimations);
  const updateAnimation = useRuntimeStore(s => s.updateAnimation);
  const removeAnimation = useRuntimeStore(s => s.removeAnimation);
  const setActiveGradientObjId = useRuntimeStore(s => s.setActiveGradientObjId);
  const selectedIds = useEditorStore(s => s.selectedIds);
  const stagedAnimType = useEditorStore(s => s.stagedAnimType);
  const setStagedAnimType = useEditorStore(s => s.setStagedAnimType);
  const stagedAnchor = useEditorStore(s => s.stagedAnchor);
  const setStagedAnchor = useEditorStore(s => s.setStagedAnchor);
  const stagedTextAnim = useEditorStore(s => s.stagedTextAnim);
  const setStagedTextAnim = useEditorStore(s => s.setStagedTextAnim);
  const moveSubType = useEditorStore(s => s.moveSubType);
  const setMoveSubType = useEditorStore(s => s.setMoveSubType);
  const stagedObjectPath = useEditorStore(s => s.stagedObjectPath);
  const setStagedObjectPath = useEditorStore(s => s.setStagedObjectPath);
  const stagedOrientation = useEditorStore(s => s.stagedOrientation);
  const setStagedOrientation = useEditorStore(s => s.setStagedOrientation);
  const stagedMotionBlur = useEditorStore(s => s.stagedMotionBlur);
  const setStagedMotionBlur = useEditorStore(s => s.setStagedMotionBlur);
  const stagedMotionBlurIntensity = useEditorStore(s => s.stagedMotionBlurIntensity);
  const setStagedMotionBlurIntensity = useEditorStore(s => s.setStagedMotionBlurIntensity);
  const stagedPoints = useEditorStore(s => s.stagedPoints);
  const setStagedPoints = useEditorStore(s => s.setStagedPoints);
  const updateStagedPoint = useEditorStore(s => s.updateStagedPoint);
  const removeStagedPoint = useEditorStore(s => s.removeStagedPoint);
  const stagedProps = useEditorStore(s => s.stagedProps);
  const stagedPropsTouched = useEditorStore(s => s.stagedPropsTouched);
  const setStagedProps = useEditorStore(s => s.setStagedProps);
  const updateStagedProp = useEditorStore(s => s.updateStagedProp);
  const morphEditingAnimId = useEditorStore(s => s.morphEditingAnimId);
  const startMorphEditing = useEditorStore(s => s.startMorphEditing);
  const stopMorphEditing = useEditorStore(s => s.stopMorphEditing);
  const activePathIndex = useEditorStore(s => s.activePathIndex);
  const setActivePathIndex = useEditorStore(s => s.setActivePathIndex);

  const propertyFocus = useEditContextProps('scene');
  const [props, setProps] = useState<Partial<ObjectProps>>({});
  // Guards the async SVG conversion below against a second click landing
  // while the first batch is in flight. Declared with the other hooks so the
  // component's hook order never depends on where the handler sits.
  const convertingSvgRef = useRef(false);

  // Memoised so the animation list, which is memoised on its own props, is not
  // re-rendered by every keystroke and colour-picker tick that only touches the
  // property mirror below.
  const selectedObjects = useMemo(
    () => objects.filter(o => selectedIds.includes(o.id)),
    [objects, selectedIds],
  );
  const isMultiSelect = selectedObjects.length > 1;
  /** The body renders one tab; which one is decided by the dock, not by state. */
  const isAnimateMode = mode === 'animate';

  const groupBounds = useMemo(() => {
    if (selectedObjects.length === 0) return null;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    selectedObjects.forEach(o => {
      const x = o.props.x || 0;
      const y = o.props.y || 0;
      const sizeX = o.props.width || o.props.size || 0;
      const sizeY = o.props.height || o.props.size || 0;
      minX = Math.min(minX, x - sizeX / 2);
      minY = Math.min(minY, y - sizeY / 2);
      maxX = Math.max(maxX, x + sizeX / 2);
      maxY = Math.max(maxY, y + sizeY / 2);
    });
    return {
      x: minX,
      y: minY,
      width: maxX - minX,
      height: maxY - minY,
      centerX: minX + (maxX - minX) / 2,
      centerY: minY + (maxY - minY) / 2
    };
  }, [selectedObjects]);

  // Local state for UI only (not shared with canvas)
  const [animDuration, setAnimDuration] = useState(1000);
  const [animDelay, setAnimDelay] = useState(0);
  const [selectedEasing, setSelectedEasing] = useState<EasingName>('easeOutCubic');
  const [stagedCustomEasing, setStagedCustomEasing] = useState<[number, number, number, number]>(DEFAULT_CUSTOM_EASING);
  const [hasCustomStartOverride, setHasCustomStartOverride] = useState(false);

  const [propertyAnimProps, setPropertyAnimProps] = useState<PropertyAnimProps>(DEFAULT_PROPERTY_ANIM_PROPS);

  const updatePropertyAnimProp = <K extends keyof PropertyAnimProps>(key: K, value: PropertyAnimProps[K]) => {
    setPropertyAnimProps(prev => ({ ...prev, [key]: value }));
  };

  const objectAnimations = useMemo(
    () => (selectedObject ? animations.filter(a => a.objId === selectedObject.id) : []),
    [animations, selectedObject],
  );

  const handleRemoveAnimation = useCallback((animId: string) => {
    if (!selectedObject) return;
    // Delegate entirely to the runtime — it already handles state restoration:
    // 1. Finds the previous animation's end-state (or initialProps as fallback)
    // 2. Applies it to the object
    // 3. Calls seekAll(currentTime) to re-evaluate all remaining animations
    // Doing additional updateObject calls here would corrupt baseProps and fight seekAll.
    removeAnimation(animId);
  }, [selectedObject, removeAnimation]);

  /**
   * What the staging form is seeded *for*, rather than the arrays it reads.
   *
   * Both arrays get a fresh identity constantly — `refreshAnimations` renews the
   * animation list on every card edit, and re-selecting the same object renews
   * the selection — so an effect keyed on them re-seeded the form on every
   * slider tick of an existing animation and threw away whatever the user had
   * dialled into it.
   *
   * Keyed on content instead: the ids present, and which objects are selected.
   * An animation added, removed, undone or replaced changes the key; editing one
   * does not, because `updateAnimation` writes back under the same id.
   */
  const selectionKey = selectedIds.join(',');
  const animationSetKey = animations.map(anim => anim.id).join(',');

  useEffect(() => {
    if (selectedObjects.length > 0) {
      // Against every selected type, not the primary's. The staged type is
      // store state that outlives a selection change, so filtering the picker
      // alone would leave an illegal choice selected and committable.
      const selected = selectedObjects.map(obj => obj.type);

      // State as well as type: a 3D turn staged against a selection that has
      // since lost its perspective would leave the box showing a choice the
      // list no longer offers.
      if (!isAnimTypeAvailableTo(stagedAnimType, selectedObjects)) {
        const firstCompatible = animTypesOfferedTo(ALL_ANIM_TYPES, selected)
          .find(type => isAnimTypeAvailableTo(type, selectedObjects)) as TAnimationType | undefined;
        if (firstCompatible) {
          setStagedAnimType(firstCompatible);
          return;
        }
      }

      if (selectedObjects.length === 1) {
        setProps(selectedObjects[0].props);
      } else {
        const commonProps: Partial<ObjectProps> = {};
        const commonWrites = commonProps as Record<keyof ObjectProps, unknown>;

        const keys = Array.from(new Set(selectedObjects.flatMap(o => Object.keys(o.props)))) as (keyof ObjectProps)[];

        keys.forEach(key => {
          const val = selectedObjects[0].props[key];
          const isCommon = selectedObjects.every(o => o.props[key] === val);
          if (isCommon) {
            commonWrites[key] = val;
          }
        });

        if (groupBounds) {
          commonProps.x = groupBounds.x;
          commonProps.y = groupBounds.y;
          commonProps.width = groupBounds.width;
          commonProps.height = groupBounds.height;
        }

        setProps(commonProps as ObjectProps);
      }

      if (isAnimateMode && stagedPoints.length === 0 && selectedObjects.length > 0) {
        const primaryObj = selectedObject || selectedObjects[0];
        const primaryObjAnims = animations.filter(a => a.objId === primaryObj.id);
        const latestAnim = primaryObjAnims.reduce((latest, current) => {
          if (!latest) return current;
          const latestEnd = (latest.delay || 0) + (latest.duration || 0);
          const currentEnd = (current.delay || 0) + (current.duration || 0);
          return currentEnd > latestEnd ? current : latest;
        }, null as Animation | null);

        const animsSortedByEnd = [...primaryObjAnims].sort((a, b) => {
          const aEnd = (a.delay || 0) + (a.duration || 0);
          const bEnd = (b.delay || 0) + (b.duration || 0);
          return bEnd - aEnd;
        });
        const animWithTargetPos = animsSortedByEnd.find(a =>
          (a.to && (a.to.x !== undefined || a.to.y !== undefined)) ||
          (a.waypoints && a.waypoints.length > 0) ||
          (a.bezier && a.bezier.length > 0)
        );

        // The authored position, matching what the animation will actually be
        // committed with — seeding these from the frame on screen put the
        // suggested path somewhere the animation would never start.
        const primaryBaseProps = primaryObj.baseProps ?? primaryObj.props;
        let baseX = primaryBaseProps.x || 0;
        let baseY = primaryBaseProps.y || 0;
        let baseDelay = 0;

        if (latestAnim) {
          baseDelay = (latestAnim.delay || 0) + (latestAnim.duration || 0);
          setAnimDelay(baseDelay);
        }

        if (animWithTargetPos) {
          if (animWithTargetPos.to && animWithTargetPos.to.x !== undefined) {
            baseX = animWithTargetPos.to.x;
            baseY = animWithTargetPos.to.y ?? baseY;
          } else if (animWithTargetPos.waypoints && animWithTargetPos.waypoints.length > 0) {
            const last = animWithTargetPos.waypoints[animWithTargetPos.waypoints.length - 1];
            baseX = last.x;
            baseY = last.y;
          } else if (animWithTargetPos.bezier && animWithTargetPos.bezier.length >= 4) {
            const last = animWithTargetPos.bezier[3];
            baseX = last.x;
            baseY = last.y;
          }
        }

        if (stagedAnimType === 'direct' || (stagedAnimType === 'move' && moveSubType === 'direct')) {
          setStagedPoints([{ x: baseX + 200, y: baseY + 200 }]);
        } else if (
          stagedAnimType === 'waypoints' ||
          (stagedAnimType === 'move' && moveSubType === 'waypoints')
        ) {
          setStagedPoints([
            { x: baseX, y: baseY },
            { x: baseX + 150, y: baseY + 150 },
            { x: baseX + 300, y: baseY + 300 }
          ]);
        } else if (
          stagedAnimType === 'bezier' ||
          (stagedAnimType === 'move' && moveSubType === 'bezier')
        ) {
          setStagedPoints([
            { x: baseX, y: baseY },
            { x: baseX + 100, y: baseY + 100 },
            { x: baseX + 200, y: baseY + 200 },
            { x: baseX + 300, y: baseY + 300 }
          ]);
        }

        // From the authored baseline, not from `getObjectSize`, which measures
        // the frame on screen. The comment below says these are seeded from the
        // authored values; measuring the drawn object is how the two halves of
        // this block came to disagree.
        const primaryBase = primaryObj.baseProps ?? primaryObj.props;
        const primarySize = getObjectSizeFromProps(primaryObj.type, primaryBase);
        const measuredWidth = primarySize.width;
        const measuredHeight = primarySize.height;

        // Seeded from the authored values, matching what the animation is
        // committed with. Reading the frame on screen meant that opening the
        // panel with the playhead inside an animation offered that frame as the
        // object's starting point, which is not where the animation would
        // actually begin.
        setPropertyAnimProps({
          fromScale: primaryBase.scale ?? 1,
          toScale: primaryBase.scale ?? 1,
          fromRotate: primaryBase.rotate ?? 0,
          toRotate: primaryBase.rotate ?? 0,
          fromX: primaryBase.x ?? 0,
          fromY: primaryBase.y ?? 0,
          toX: primaryBase.x ?? 0,
          toY: primaryBase.y ?? 0,
          fromOpacity: primaryBase.opacity ?? 1,
          toOpacity: primaryBase.opacity ?? 1,
          fromColorEnabled: true,
          toColorEnabled: true,
          fromColorOpacity: primaryBase.colorOpacity ?? 1,
          toColorOpacity: primaryBase.colorOpacity ?? 1,
          fromGradientColor1Opacity: resolveGradientStartOpacity(primaryBase),
          toGradientColor1Opacity: resolveGradientStartOpacity(primaryBase),
          fromGradientColor2Opacity: resolveGradientEndOpacity(primaryBase),
          toGradientColor2Opacity: resolveGradientEndOpacity(primaryBase),
          fromGradientType: primaryBase.gradientType || 'solid',
          toGradientType: primaryBase.gradientType || 'solid',
          // Through the canonical resolver. Reaching for `gradientColor1` first
          // is the exact failure `resolveSolidFill`'s comment says was closed:
          // switching a box from Linear back to Solid writes only
          // `gradientType` and leaves the old stop behind, so this offered the
          // abandoned gradient colour to animate from while the canvas painted
          // the solid one. `bgColor` was not consulted at all.
          fromColor: resolveFillStop(primaryBase),
          toColor: resolveFillStop(primaryBase),
          fromGradientColor2: primaryBase.gradientColor2 ?? '#000000',
          toGradientColor2: primaryBase.gradientColor2 ?? '#000000',
          fromGradientStart: { ...resolveGradientStartPoint(primaryBase) },
          toGradientStart: { ...resolveGradientStartPoint(primaryBase) },
          fromGradientEnd: { ...resolveGradientEndPoint(primaryBase) },
          toGradientEnd: { ...resolveGradientEndPoint(primaryBase) },
          fromRadialRadius: primaryBase.radialRadius ?? 0.5,
          toRadialRadius: primaryBase.radialRadius ?? 0.5,
          fromShadow: true,
          fromShadowColor: primaryBase.shadowColor ?? '#000000',
          fromShadowBlur: primaryBase.shadowBlur ?? unsetValue('shadowBlur', 0),
          fromShadowOffsetX: primaryBase.shadowOffsetX ?? 0,
          fromShadowOffsetY: primaryBase.shadowOffsetY ?? 0,
          fromShadowOpacity: primaryBase.shadowOpacity ?? 1,
          toShadow: true,
          toShadowColor: primaryBase.shadowColor ?? '#000000',
          toShadowBlur: primaryBase.shadowBlur ?? unsetValue('shadowBlur', 0),
          toShadowOffsetX: primaryBase.shadowOffsetX ?? 0,
          toShadowOffsetY: primaryBase.shadowOffsetY ?? 0,
          toShadowOpacity: primaryBase.shadowOpacity ?? 1,
          fromVisible: primaryBase.display !== false,
          toVisible: primaryBase.display !== false,
          fromWidth: Math.round(measuredWidth),
          fromHeight: Math.round(measuredHeight),
          toWidth: Math.round(measuredWidth),
          toHeight: Math.round(measuredHeight),
          fromCornerRadius: primaryBase.cornerRadius ?? 0,
          toCornerRadius: primaryBase.cornerRadius ?? 0,
          fromStroke: true,
          fromStrokeColor: primaryBase.strokeColor ?? '#000000',
          fromStrokeWidth: primaryBase.strokeWidth ?? unsetValue('strokeWidth', 1),
          fromStrokeOpacity: primaryBase.strokeOpacity ?? unsetValue('strokeOpacity', 1),
          toStroke: true,
          toStrokeColor: primaryBase.strokeColor ?? '#000000',
          toStrokeWidth: primaryBase.strokeWidth ?? unsetValue('strokeWidth', 1),
          toStrokeOpacity: primaryBase.strokeOpacity ?? unsetValue('strokeOpacity', 1),
          fromSkewX: primaryBase.skewX ?? 0,
          toSkewX: primaryBase.skewX ?? 0,
          fromSkewY: primaryBase.skewY ?? 0,
          toSkewY: primaryBase.skewY ?? 0,
          fromRotateX: primaryBase.rotateX ?? 0,
          toRotateX: primaryBase.rotateX ?? 0,
          fromRotateY: primaryBase.rotateY ?? 0,
          toRotateY: primaryBase.rotateY ?? 0,
          fromPerspective: primaryBase.perspective ?? DEFAULT_PERSPECTIVE,
          toPerspective: primaryBase.perspective ?? DEFAULT_PERSPECTIVE,
          fromVolume: primaryBase.volume ?? 1,
          toVolume: primaryBase.volume ?? 1,
          fromBlur: primaryBase.blur ?? 0,
          toBlur: primaryBase.blur ?? 0,
          fromBackdropBlur: getActiveBackdropBlur(primaryBase) ?? 0,
          toBackdropBlur: getActiveBackdropBlur(primaryBase) ?? 0,
        });

        // The object's own anchor is where a new animation starts from, so a
        // pivot placed in the Transform panel is the one the animation gets
        // without having to be chosen twice. Still overridable per animation —
        // this seeds the picker, it does not replace it.
        setStagedAnchor(objectAnchor(primaryBase));

        /**
         * What the staging form starts from: exactly the keys its form renders.
         *
         * The eight blur keys used to be seeded here and no form in this branch
         * shows one, so they rode along into the committed target — and a key in
         * the target is a key the animation owns for good.
         *
         * Two ways that bit. On an object that never had blur they were present
         * and undefined, which `Object.keys` keeps, so the interpolator walked
         * them; with no entry in `ANIMATABLE_PROP_DEFAULTS` both ends resolved
         * to a literal `0` and a boolean property ended up holding the number
         * zero, saved to disk. On an object that *did* have blur they were real
         * values, and the interpolator snaps a boolean to its target from the
         * first frame — so turning the blur off afterwards did nothing, because
         * every seek switched it back on and pinned the amount.
         *
         * Not fixed by adding the flags to that table: it also seeds every
         * animated object's baseline, so a `false` there would switch blur off
         * on every object whose blur was set by amount alone — a shape
         * `blurHelper` documents as shipped in saved projects. Blur is authored
         * by its own animation types, which build their `from`/`to` from the
          * blur form and never read this.
          */
        const baseStagedProps = {
          rotate: primaryBase.rotate || 0,
          scale: primaryBase.scale || 1,
          opacity: primaryBase.opacity !== undefined ? primaryBase.opacity : 1,
          width: Math.round(measuredWidth),
          height: Math.round(measuredHeight),
          skewX: primaryBase.skewX || 0,
          skewY: primaryBase.skewY || 0,
          cornerRadius: primaryBase.cornerRadius || 0,
        };

        const latestTo = latestAnim?.to || {};
        const { x: _x, y: _y, ...otherToProps } = latestTo;

        const cleanToProps = { ...otherToProps };
        if (stagedAnimType !== 'visibility') {
          delete cleanToProps.display;
        }
        if (stagedAnimType !== 'videoFreeze') {
          delete cleanToProps.videoFreezeTime;
        }

        const existingPathPoints = useEditorStore.getState().stagedProps.pathPoints;
        const existingPaths = useEditorStore.getState().stagedProps.paths;
        setStagedProps({
          ...baseStagedProps,
          ...cleanToProps,
          ...(existingPathPoints ? { pathPoints: existingPathPoints } : {}),
          ...(existingPaths ? { paths: existingPaths } : {})
        });

        if (stagedAnimType === 'morph' && primaryObj && (!existingPaths || existingPaths.length === 0)) {
          // Seed from the shape state after the last existing morph (not the
          // base shape) so a follow-up morph continues where the previous ended
          const pathsToCopy = getShapeStateAfterMorphs(primaryObj, animations);
          useEditorStore.getState().updateStagedProp('paths', JSON.parse(JSON.stringify(pathsToCopy)));
          useEditorStore.getState().updateStagedProp('pathPoints', JSON.parse(JSON.stringify(pathsToCopy[0]?.pathPoints || [])));
        }
      }
    }
  }, [selectionKey, isAnimateMode, stagedAnimType, moveSubType, animationSetKey]);

  // Handle external object updates (undo/redo, animations, etc)
  useEffect(() => {
    if (selectedObjects.length === 1) {
      const objProps = selectedObjects[0].props;
      // Shallow comparison to avoid redundant updates and overwriting local state while typing
      const isDifferent = (Object.keys(objProps) as (keyof ObjectProps)[]).some(k => objProps[k] !== props[k]);
      if (isDifferent) {
        setProps(objProps);
      }
    }
  }, [objects]);

  if (selectedObjects.length === 0) {
    return (
      <Panel onContextMenu={(e) => e.preventDefault()} {...propertyFocus}>
        <PanelContent>
          <div className="flex h-32 items-center justify-center">
            <p className="text-sm text-muted-foreground">No selection</p>
          </div>
        </PanelContent>
      </Panel>
    );
  }

  const handleChange = (key: keyof ObjectProps, value: ObjectPropValue, options: CommandOptions = {}) => {
    // The displayed value, which for a multi-selection is the group bounds rather
    // than any one object. Only the spatial maths below may use it.
    const prevValue = props[key] ?? 0;
    const newProps = { ...props, [key]: value };
    setProps(newProps);

    if (isMultiSelect && groupBounds && (key === 'x' || key === 'y' || key === 'rotate' || key === 'scale')) {
      // These four keys are always numeric, so the spatial maths below is safe.
      const numericValue = Number(value);
      const numericPrevValue = Number(prevValue);
      const delta = numericValue - numericPrevValue;

      const updates = selectedObjects.map(obj => {
        const prevObjProps = { ...obj.props };
        let newObjProps: Partial<ObjectProps> = {};

        if (key === 'x' || key === 'y') {
          newObjProps = { [key]: (obj.props[key] || 0) + delta };
        } else if (key === 'rotate') {
          const angleRad = delta * (Math.PI / 180);
          const cos = Math.cos(angleRad);
          const sin = Math.sin(angleRad);
          const relX = (obj.props.x || 0) - groupBounds.centerX;
          const relY = (obj.props.y || 0) - groupBounds.centerY;
          const newX = groupBounds.centerX + (relX * cos - relY * sin);
          const newY = groupBounds.centerY + (relX * sin + relY * cos);

          newObjProps = {
            rotate: (obj.props.rotate || 0) + delta,
            x: newX,
            y: newY
          };
        } else if (key === 'scale') {
          const ratio = numericValue / (numericPrevValue || 1);
          const relX = (obj.props.x || 0) - groupBounds.centerX;
          const relY = (obj.props.y || 0) - groupBounds.centerY;

          newObjProps = {
            scale: (obj.props.scale || 1) * ratio,
            x: groupBounds.centerX + relX * ratio,
            y: groupBounds.centerY + relY * ratio,
            width: obj.props.width ? obj.props.width * ratio : undefined,
            height: obj.props.height ? obj.props.height * ratio : undefined,
            size: obj.props.size ? obj.props.size * ratio : undefined,
          };
        }
        return { objectId: obj.id, prevProps: prevObjProps, newProps: newObjProps };
      });
      useHistoryStore.getState().executeCommand(new UpdateMultiplePropertiesCommand(updates, options));
    } else if (isMultiSelect) {
      const updates = selectedObjects.map(obj => ({
        objectId: obj.id,
        prevProps: { [key]: obj.props[key] },
        newProps: { [key]: value }
      }));
      useHistoryStore.getState().executeCommand(new UpdateMultiplePropertiesCommand(updates, options));
    } else if (selectedObject) {
      // Snapshot the object's own value, not the displayed one: `prevValue`
      // substitutes 0 for an unset property, so undoing the first edit of a
      // colour, font or path would write a 0 into it instead of clearing it.
      const previous = selectedObject.props[key];
      useHistoryStore.getState().executeCommand(new UpdatePropertyCommand(selectedObject.id, { [key]: previous }, { [key]: value }, options));
    }
  };

  const handleBatchChange = (propsMap: Partial<ObjectProps>, options: CommandOptions = {}) => {
    const newProps = { ...props, ...propsMap };
    setProps(newProps);

    const changedKeys = Object.keys(propsMap) as (keyof ObjectProps)[];

    if (isMultiSelect) {
      const updates = selectedObjects.map(obj => {
        const prevObjProps: Partial<ObjectProps> = {};
        const newObjProps: Partial<ObjectProps> = {};
        const prevWrites = prevObjProps as Record<keyof ObjectProps, unknown>;
        const newWrites = newObjProps as Record<keyof ObjectProps, unknown>;
        changedKeys.forEach(k => {
          prevWrites[k] = obj.props[k];
          newWrites[k] = propsMap[k];
        });
        return { objectId: obj.id, prevProps: prevObjProps, newProps: newObjProps };
      });
      useHistoryStore.getState().executeCommand(new UpdateMultiplePropertiesCommand(updates, options));
    } else if (selectedObject) {
      const prevPropsMap: Partial<ObjectProps> = {};
      const prevWrites = prevPropsMap as Record<keyof ObjectProps, unknown>;
      changedKeys.forEach(k => {
        prevWrites[k] = selectedObject.props[k];
      });
      useHistoryStore.getState().executeCommand(new UpdatePropertyCommand(selectedObject.id, prevPropsMap, propsMap, options));
    }
  };

  // The start offset trims the head of the source file, so the clip has
  // (duration - offset) of media left. Keep the stop timestamp in sync with that.
  const handleMediaStartOffsetChange = (rawVal: number) => {
    const mediaDuration = props.duration || 0;
    const prevOffset = props.mediaStartOffset || 0;
    const newOffset = mediaDuration > 0
      ? Math.max(0, Math.min(rawVal, Math.max(0, mediaDuration - 0.1)))
      : Math.max(0, rawVal);

    const updates: Partial<ObjectProps> = { mediaStartOffset: roundNum(newOffset, 3) };

    if (mediaDuration > 0) {
      const delay = props.mediaDelay ?? props.audioDelay ?? 0;
      const currentStopAt = props.mediaStopAt ?? props.audioStopAt;
      const maxStopAt = delay + (mediaDuration - newOffset);
      // Shift an explicit stop timestamp by the offset delta, otherwise fall back to the new media end
      const shifted = (currentStopAt !== undefined && currentStopAt !== null)
        ? currentStopAt - (newOffset - prevOffset)
        : maxStopAt;
      const newStopAt = roundNum(Math.max(delay + 0.1, Math.min(shifted, maxStopAt)), 3);
      updates.mediaStopAt = newStopAt;
      updates.audioStopAt = newStopAt;
    }

    handleBatchChange(updates);
  };

  const handleAddStagedAnimation = () => {
    if (selectedObjects.length === 0) return;

    const primaryObj = selectedObject || selectedObjects[0];
    if (!primaryObj) return;

    const primaryObjAnims = animations.filter(a => a.objId === primaryObj.id);
    const primaryAnimsSortedByEnd = [...primaryObjAnims].sort((a, b) => {
      const aEnd = (a.delay || 0) + (a.duration || 0);
      const bEnd = (b.delay || 0) + (b.duration || 0);
      return bEnd - aEnd;
    });
    const primaryAnimWithTargetPos = primaryAnimsSortedByEnd.find(a =>
      (a.to && (a.to.x !== undefined || a.to.y !== undefined)) ||
      (a.waypoints && a.waypoints.length > 0) ||
      (a.bezier && a.bezier.length > 0)
    );

    // The authored position, not the frame on screen. Reading `props` here
    // meant that staging an animation with the playhead inside another one
    // started the new animation wherever that frame happened to put the object
    // rather than where the object lives — and disagreed with the ghost
    // preview, which has always read the baseline.
    const primaryBase = primaryObj.baseProps ?? primaryObj.props;
    let primaryStartX = primaryBase.x || 0;
    let primaryStartY = primaryBase.y || 0;
    if (primaryAnimWithTargetPos) {
      if (primaryAnimWithTargetPos.to && primaryAnimWithTargetPos.to.x !== undefined) {
        primaryStartX = primaryAnimWithTargetPos.to.x;
        primaryStartY = primaryAnimWithTargetPos.to.y ?? primaryStartY;
      } else if (primaryAnimWithTargetPos.waypoints && primaryAnimWithTargetPos.waypoints.length > 0) {
        const last = primaryAnimWithTargetPos.waypoints[primaryAnimWithTargetPos.waypoints.length - 1];
        primaryStartX = last.x;
        primaryStartY = last.y;
      } else if (primaryAnimWithTargetPos.bezier && primaryAnimWithTargetPos.bezier.length >= 4) {
        const last = primaryAnimWithTargetPos.bezier[3];
        primaryStartX = last.x;
        primaryStartY = last.y;
      }
    }

    // Collected first, then committed together so adding an animation across a
    // multi-selection is a single undo step rather than one per object.
    const pendingConfigs: AnimationConfig[] = [];

    selectedObjects.forEach(obj => {
      const objAnimations = animations.filter(a => a.objId === obj.id);
      const latestAnim = objAnimations.reduce((latest, current) => {
        if (!latest) return current;
        const latestEnd = (latest.delay || 0) + (latest.duration || 0);
        const currentEnd = (current.delay || 0) + (current.duration || 0);
        return currentEnd > latestEnd ? current : latest;
      }, null as Animation | null);

      const objAnimsSortedByEnd = [...objAnimations].sort((a, b) => {
        const aEnd = (a.delay || 0) + (a.duration || 0);
        const bEnd = (b.delay || 0) + (b.duration || 0);
        return bEnd - aEnd;
      });
      const objAnimWithTargetPos = objAnimsSortedByEnd.find(a =>
        (a.to && (a.to.x !== undefined || a.to.y !== undefined)) ||
        (a.waypoints && a.waypoints.length > 0) ||
        (a.bezier && a.bezier.length > 0)
      );

      // Likewise: an animation starts from the object as authored. The engine
      // derives `from` the same way — chained off `baseProps` — so taking the
      // evaluated frame here would be immediately contradicted by the first
      // re-derivation.
      const base = obj.baseProps ?? obj.props;

      // Measured off that baseline too. Every key below read it except these
      // two, which came from `getObjectSize` — the frame on screen — so a
      // `from` staged with the playhead inside a resize named the width the
      // object happened to be showing and the authored value of everything
      // else. The other block seeding these has already been moved; this was
      // the half left behind.
      const objSize = getObjectSizeFromProps(obj.type, base);
      const measuredWidth = objSize.width;
      const measuredHeight = objSize.height;
      let fromProps: Partial<ObjectProps> = {
        x: base.x,
        y: base.y,
        rotate: base.rotate || 0,
        scale: base.scale || 1,
        opacity: base.opacity !== undefined ? base.opacity : 1,
        width: Math.round(measuredWidth),
        height: Math.round(measuredHeight),
        skewX: base.skewX || 0,
        skewY: base.skewY || 0,
        cornerRadius: base.cornerRadius || 0,
        blur: base.blur || 0,
        volume: base.volume !== undefined ? base.volume : 1,
      };

      if (latestAnim && latestAnim.to) {
        fromProps = { ...fromProps, ...latestAnim.to };
      }

      if (objAnimWithTargetPos) {
        if (objAnimWithTargetPos.to && objAnimWithTargetPos.to.x !== undefined) {
          fromProps.x = objAnimWithTargetPos.to.x;
          fromProps.y = objAnimWithTargetPos.to.y;
        } else if (objAnimWithTargetPos.waypoints && objAnimWithTargetPos.waypoints.length > 0) {
          const last = objAnimWithTargetPos.waypoints[objAnimWithTargetPos.waypoints.length - 1];
          fromProps.x = last.x;
          fromProps.y = last.y;
        } else if (objAnimWithTargetPos.bezier && objAnimWithTargetPos.bezier.length >= 4) {
          const last = objAnimWithTargetPos.bezier[3];
          fromProps.x = last.x;
          fromProps.y = last.y;
        }
      }

      const config: AnimationConfig = {
        obj: obj,
        duration: animDuration,
        delay: animDelay,
        easingName: selectedEasing,
        customEasing: selectedEasing === 'custom' ? stagedCustomEasing : undefined,
        type: stagedAnimType,
        // Only where the form offers the control, for the same reason as the
        // anchor below: a toggle left on for one type must not ride along on a
        // type that never showed it. Once true, `recalculateDerivedAnimations`
        // stops re-deriving `from` for the life of the animation, so a waypoints
        // animation committed this way has its start state frozen for good.
        hasCustomFrom: stagesInitialValue(stagedAnimType, moveSubType) && hasCustomStartOverride,
        // Only where it means something, so an anchor left over from an earlier
        // choice cannot ride along on a type that ignores it.
        anchor: isAnchorable(stagedAnimType) ? stagedAnchor : undefined,
        from: fromProps,
      };

      if (['scale', 'rotate', 'move', 'opacity', 'color', 'shadow', 'visibility', 'resize', 'cornerRadius', 'stroke', 'skew', 'rotate3d', 'volume', 'morph', 'blur', 'backgroundBlur', 'backdropBlur'].includes(stagedAnimType)) {
        if (stagedAnimType === 'scale') {
          config.from = { scale: propertyAnimProps.fromScale };
          config.to = { scale: propertyAnimProps.toScale };
        } else if (stagedAnimType === 'rotate') {
          config.from = { rotate: propertyAnimProps.fromRotate };
          config.to = { rotate: propertyAnimProps.toRotate };
        } else if (stagedAnimType === 'move') {
          config.from = { x: propertyAnimProps.fromX, y: propertyAnimProps.fromY };
          const objStartX = fromProps.x || 0;
          const objStartY = fromProps.y || 0;
          // The staged points are where the user pointed on screen, but a
          // target is stored as an authored value. While an anchored transform
          // is running the object is drawn away from where it is authored, so
          // committing a picked point as-is would land the object short of it
          // by exactly that distance. Folded into the per-object offset, so
          // every kind of target below is converted at one place.
          const pointed = runtime?.getAnchorCompensation(obj.id) ?? { x: 0, y: 0 };
          const dx = objStartX - primaryStartX - pointed.x;
          const dy = objStartY - primaryStartY - pointed.y;

          if (moveSubType === 'objectPath' && stagedObjectPath) {
            config.objectPath = { ...stagedObjectPath };
            // The start is wherever the path begins, so there is no initial
            // position for the user to have overridden.
            config.hasCustomFrom = false;
            config.from = { x: objStartX, y: objStartY };
            // No target is set here on purpose. Where a followed path leaves
            // the object is derived from the live guide, and the runtime fills
            // it in as it chains this object's animations — computing it a
            // second time here would be a copy that could disagree.
          } else if (moveSubType === 'direct' && stagedPoints[0]) {
            config.to = { x: stagedPoints[0].x + dx, y: stagedPoints[0].y + dy };
          } else if (moveSubType === 'waypoints') {
            config.waypoints = buildWaypoints(stagedPoints, { x: primaryStartX, y: primaryStartY }, dx, dy);
            config.to = { x: (stagedPoints[stagedPoints.length - 1]?.x || objStartX) + dx, y: (stagedPoints[stagedPoints.length - 1]?.y || objStartY) + dy };
          } else if (moveSubType === 'bezier') {
            // One rule for what N staged points mean, shared with the canvas
            // preview and the ghost. Written out here, the three-point case
            // silently discarded the middle handle the user had just dragged.
            const cubic = toCubic(stagedPoints);
            if (cubic) {
              config.bezier = cubic.map(p => ({ x: p.x + dx, y: p.y + dy })) as BezierPoints;
              config.to = { x: cubic[3].x + dx, y: cubic[3].y + dy };
            }
          }
        } else if (stagedAnimType === 'opacity') {
          config.from = { opacity: propertyAnimProps.fromOpacity };
          config.to = { opacity: propertyAnimProps.toOpacity };
        } else if (stagedAnimType === 'color') {
          const colorKey = obj.type === 'text' ? 'textColor' : 'color';
          config.from = {
            colorEnabled: true,
            [colorKey]: propertyAnimProps.fromColor,
            gradientColor1: propertyAnimProps.fromColor,
            gradientColor2: propertyAnimProps.fromGradientColor2,
            gradientType: propertyAnimProps.fromGradientType,
            colorOpacity: propertyAnimProps.fromColorOpacity,
            gradientColor1Opacity: propertyAnimProps.fromGradientColor1Opacity,
            gradientColor2Opacity: propertyAnimProps.fromGradientColor2Opacity,
            gradientStart: { ...resolveGradientStartPoint({ gradientStart: propertyAnimProps.fromGradientStart, gradientType: propertyAnimProps.fromGradientType }) },
            gradientEnd: { ...resolveGradientEndPoint({ gradientEnd: propertyAnimProps.fromGradientEnd, gradientType: propertyAnimProps.fromGradientType }) },
            radialRadius: propertyAnimProps.fromRadialRadius ?? 0.5,
          };
          config.to = {
            colorEnabled: propertyAnimProps.toColorEnabled,
            [colorKey]: propertyAnimProps.toColor,
            gradientColor1: propertyAnimProps.toColor,
            gradientColor2: propertyAnimProps.toGradientColor2,
            gradientType: propertyAnimProps.toGradientType,
            colorOpacity: propertyAnimProps.toColorOpacity,
            gradientColor1Opacity: propertyAnimProps.toGradientColor1Opacity,
            gradientColor2Opacity: propertyAnimProps.toGradientColor2Opacity,
            gradientStart: { ...resolveGradientStartPoint({ gradientStart: propertyAnimProps.toGradientStart, gradientType: propertyAnimProps.toGradientType }) },
            gradientEnd: { ...resolveGradientEndPoint({ gradientEnd: propertyAnimProps.toGradientEnd, gradientType: propertyAnimProps.toGradientType }) },
            radialRadius: propertyAnimProps.toRadialRadius ?? 0.5,
          };
        } else if (stagedAnimType === 'shadow') {
          config.from = {
            shadow: true,
            shadowColor: propertyAnimProps.fromShadowColor,
            shadowBlur: propertyAnimProps.fromShadowBlur,
            shadowOffsetX: propertyAnimProps.fromShadowOffsetX,
            shadowOffsetY: propertyAnimProps.fromShadowOffsetY,
            shadowOpacity: propertyAnimProps.fromShadowOpacity
          };
          config.to = {
            shadow: true,
            shadowColor: propertyAnimProps.toShadowColor,
            shadowBlur: propertyAnimProps.toShadowBlur,
            shadowOffsetX: propertyAnimProps.toShadowOffsetX,
            shadowOffsetY: propertyAnimProps.toShadowOffsetY,
            shadowOpacity: propertyAnimProps.toShadowOpacity
          };
        } else if (stagedAnimType === 'visibility') {
          config.from = { display: propertyAnimProps.fromVisible };
          config.to = { display: propertyAnimProps.toVisible };
        } else if (stagedAnimType === 'resize') {
          config.from = { width: propertyAnimProps.fromWidth, height: propertyAnimProps.fromHeight };
          config.to = { width: propertyAnimProps.toWidth, height: propertyAnimProps.toHeight };
        } else if (stagedAnimType === 'cornerRadius') {
          config.from = { cornerRadius: propertyAnimProps.fromCornerRadius };
          config.to = { cornerRadius: propertyAnimProps.toCornerRadius };
        } else if (stagedAnimType === 'stroke') {
          config.from = {
            stroke: true,
            strokeColor: propertyAnimProps.fromStrokeColor,
            strokeWidth: propertyAnimProps.fromStrokeWidth,
            strokeOpacity: propertyAnimProps.fromStrokeOpacity,
          };
          config.to = {
            stroke: true,
            strokeColor: propertyAnimProps.toStrokeColor,
            strokeWidth: propertyAnimProps.toStrokeWidth,
            strokeOpacity: propertyAnimProps.toStrokeOpacity,
          };
        } else if (stagedAnimType === 'skew') {
          config.from = { skewX: propertyAnimProps.fromSkewX, skewY: propertyAnimProps.fromSkewY };
          config.to = { skewX: propertyAnimProps.toSkewX, skewY: propertyAnimProps.toSkewY };
        } else if (stagedAnimType === 'rotate3d') {
          // Z is the object's own `rotate`, so it reuses the staging field the
          // Rotation type already fills from the same property — one property,
          // one box, whichever type is being staged.
          config.from = {
            rotateX: propertyAnimProps.fromRotateX,
            rotateY: propertyAnimProps.fromRotateY,
            rotate: propertyAnimProps.fromRotate,
            // The lens as well as the angles: a turn that also widens reads
            // as the camera moving in, which the three angles alone cannot do.
            perspective: propertyAnimProps.fromPerspective,
          };
          config.to = {
            rotateX: propertyAnimProps.toRotateX,
            rotateY: propertyAnimProps.toRotateY,
            rotate: propertyAnimProps.toRotate,
            perspective: propertyAnimProps.toPerspective,
          };
        } else if (stagedAnimType === 'volume') {
          config.from = { volume: propertyAnimProps.fromVolume };
          config.to = { volume: propertyAnimProps.toVolume };
        } else if (stagedAnimType === 'blur') {
          config.from = { blur: propertyAnimProps.fromBlur, blurEnabled: propertyAnimProps.fromBlur > 0 };
          config.to = { blur: propertyAnimProps.toBlur, blurEnabled: propertyAnimProps.toBlur > 0 };
        } else if (stagedAnimType === 'backgroundBlur' || stagedAnimType === 'backdropBlur') {
          config.from = {
            backdropBlur: propertyAnimProps.fromBackdropBlur,
            bgBlur: propertyAnimProps.fromBackdropBlur,
            backgroundBlur: propertyAnimProps.fromBackdropBlur,
            backdropBlurEnabled: propertyAnimProps.fromBackdropBlur > 0,
            bgBlurEnabled: propertyAnimProps.fromBackdropBlur > 0,
            backgroundBlurEnabled: propertyAnimProps.fromBackdropBlur > 0
          };
          config.to = {
            backdropBlur: propertyAnimProps.toBackdropBlur,
            bgBlur: propertyAnimProps.toBackdropBlur,
            backgroundBlur: propertyAnimProps.toBackdropBlur,
            backdropBlurEnabled: propertyAnimProps.toBackdropBlur > 0,
            bgBlurEnabled: propertyAnimProps.toBackdropBlur > 0,
            backgroundBlurEnabled: propertyAnimProps.toBackdropBlur > 0
          };
        } else if (stagedAnimType === 'morph') {
          const currentPaths = getShapePaths(obj.props);
          const targetPaths = stagedProps.paths && stagedProps.paths.length > 0
            ? JSON.parse(JSON.stringify(stagedProps.paths))
            : (stagedProps.pathPoints ? [{ isClosed: true, pathPoints: JSON.parse(JSON.stringify(stagedProps.pathPoints)) }] : currentPaths);
          config.from = { paths: currentPaths, pathPoints: currentPaths[0]?.pathPoints || [] };
          // `to` alone. The two lines that also wrote `config.morphPaths` and
          // `config.morphPoints` were assigning the same arrays a second time,
          // and `Runtime.add` names neither in the animation it assembles — so
          // they never reached one. Copying them across instead of deleting
          // them would have started storing one fact twice, which every reader
          // then has to break a tie over.
          config.to = { paths: targetPaths, pathPoints: targetPaths[0]?.pathPoints || [] };
        }
      } else {
        const objStartX = fromProps.x || 0;
        const objStartY = fromProps.y || 0;
        // As above: a picked point is converted into an authored one.
        const pointed = runtime?.getAnchorCompensation(obj.id) ?? { x: 0, y: 0 };
        const dx = objStartX - primaryStartX - pointed.x;
        const dy = objStartY - primaryStartY - pointed.y;

        // What the user actually changed, not what the form happens to hold.
        // The form is seeded with the object's whole current transform on every
        // open, so spreading `stagedProps` handed the engine all eight
        // transform keys to own whenever anyone staged anything — and an
        // animation owns every key it names for its whole span, so editing the
        // width of an object with a rotate animation on it appeared to do
        // nothing while that animation was eligible.
        const target = stagedTargetChanges(stagedProps, stagedPropsTouched);

        if (stagedAnimType === 'direct' && stagedPoints[0]) {
          config.to = {
            x: stagedPoints[0].x + dx,
            y: stagedPoints[0].y + dy,
            ...target
          };
        } else if (stagedAnimType === 'waypoints') {
          const waypoints = buildWaypoints(stagedPoints, { x: primaryStartX, y: primaryStartY }, dx, dy);
          config.waypoints = waypoints;
          const lastWp = waypoints.length > 0 ? waypoints[waypoints.length - 1] : undefined;
          config.to = {
            ...(lastWp ? { x: lastWp.x, y: lastWp.y } : {}),
            ...target
          };
        } else if (stagedAnimType === 'bezier') {
          const legacyCubic = toCubic(stagedPoints);
          if (legacyCubic) {
            const mappedBezier = legacyCubic.map(p => ({
              x: p.x + dx,
              y: p.y + dy
            })) as BezierPoints;
            config.bezier = mappedBezier;
            const lastPt = mappedBezier[mappedBezier.length - 1];
            config.to = {
              ...(lastPt ? { x: lastPt.x, y: lastPt.y } : {}),
              ...target
            };
          } else if (Object.keys(target).length > 0) {
            config.to = { ...target };
          }
        } else if (stagedAnimType === 'text') {
          if (obj.type === 'text') {
            // Empty property bags, and no width/height lock. The lock existed
            // because a truncated string measured narrower and re-wrapped as it
            // typed on; the renderer lays out the full string now, so freezing
            // the box would only stop an auto-sized text object resizing again.
            const parts = buildTextAnimationParts(stagedTextAnim);
            config.textAnim = parts.textAnim;
            config.from = parts.from;
            config.to = parts.to;
            // No initial-value form is offered for text, so a leftover `true`
            // would only stop `from` being derived.
            config.hasCustomFrom = undefined;
          }
        } else if (stagedAnimType === 'visibility') {
          config.to = {
            ...target,
            display: stagedProps.display !== undefined ? stagedProps.display : true
          };
        } else if (stagedAnimType === 'videoFreeze') {
          config.to = {
            ...target,
            videoFreezeTime: stagedProps.videoFreezeTime || 0
          };
        }

        // `from` is narrowed to match. The engine unions `from` with `to` when
        // deciding what an animation drives, so a twelve-key `from` made every
        // one of those keys the animation's for its whole span — a plain move
        // pinned a video's volume and an image's blur, because they were named
        // in a bag nobody looked at.
        config.from = narrowFrom(fromProps, config.to ?? {}, isPathAnimType(stagedAnimType));
      }

      // Every travelling animation, rather than only a `move`: the three
      // compound movements describe a journey with a direction too, and the
      // engine reads both fields off whatever it finds them on.
      //
      // Left unset for the defaults, so an animation that does not turn and
      // does not smear carries no record of the choice not to, and no intensity
      // that nothing reads.
      if (isPathAnimType(stagedAnimType)) {
        config.orientation = stagedOrientation === 'global' ? undefined : stagedOrientation;
        config.motionBlur = stagedMotionBlur || undefined;
        config.motionBlurIntensity = stagedMotionBlur ? stagedMotionBlurIntensity : undefined;
      }

      if (config.to) {
        if (!['scale', 'rotate', 'move', 'opacity', 'color', 'shadow', 'visibility', 'resize', 'cornerRadius', 'stroke', 'skew', 'rotate3d', 'volume', 'morph', 'blur', 'backgroundBlur', 'backdropBlur'].includes(stagedAnimType)) {
          if (stagedAnimType !== 'visibility') {
            delete config.to.display;
          }
          if (stagedAnimType !== 'videoFreeze') {
            delete config.to.videoFreezeTime;
          }
        }
      }
      if (config.from) {
        if (!['scale', 'rotate', 'move', 'opacity', 'color', 'shadow', 'visibility', 'resize', 'cornerRadius', 'stroke', 'skew', 'rotate3d', 'volume', 'morph', 'blur', 'backgroundBlur', 'backdropBlur'].includes(stagedAnimType)) {
          if (stagedAnimType !== 'visibility') {
            delete config.from.display;
          }
          if (stagedAnimType !== 'videoFreeze') {
            delete config.from.videoFreezeTime;
          }
        }
      }

      pendingConfigs.push(config);
    });

    // A 3D animation on an object that has never been in 3D would drive two
    // numbers the renderer clamps to nought, because `perspectiveEnabled` gates
    // them. So adding one turns 3D on, exactly as the panel's own cube does —
    // rather than naming the switch in the animation's own bag, which would make
    // that cube inert for as long as the animation was eligible.
    addAnimations(pendingConfigs);

    setStagedPoints([]);
    setStagedProps({});
    // Reset with the rest of the staged state. The committed animation already
    // has its authored start — `config.from` was read before this — and editing
    // it afterwards is done on its own card, which carries its own toggle.
    setHasCustomStartOverride(false);
    useEditorStore.getState().setMorphEditingAnimId(null);
    useEditorStore.getState().setEditingShapeId(null);
    useEditorStore.getState().setToolMode('select');
  };

  /** Bakes the selected SVG's artwork down into editable shape paths (undoable). */
  const handleConvertSvgToShape = async () => {
    if (!selectedObject || convertingSvgRef.current) return;
    // The conversion runs on the SVG import worker, so the click handler now
    // awaits; the in-flight ref lives with the other hooks at the top of the
    // component.
    convertingSvgRef.current = true;
    try {
      const result = await convertSvgObjectToShape(selectedObject.id);
      if (!result.ok) {
        void showDialogWindow(result.message, 'error');
      }
    } finally {
      convertingSvgRef.current = false;
    }
  };

  const handleToggleMorphStaging = () => {
    if (morphEditingAnimId === STAGING_MORPH_ID) {
      stopMorphEditing();
      return;
    }
    if (!selectedObject || !(selectedObject.props.paths || selectedObject.props.pathPoints)) return;
    if (!stagedProps.paths || stagedProps.paths.length === 0) {
      const pathsToCopy = getShapePaths(selectedObject.props);
      updateStagedProp('paths', JSON.parse(JSON.stringify(pathsToCopy)));
      updateStagedProp('pathPoints', JSON.parse(JSON.stringify(pathsToCopy[0]?.pathPoints || [])));
    }
    startMorphEditing(STAGING_MORPH_ID, selectedObject.id);
  };

  const selectedTypes = Array.from(new Set(selectedObjects.map(o => o.type)));
  const allSameType = selectedTypes.length === 1;
  const primaryType = selectedObjects[0].type;
  const isTextSelected = selectedTypes.includes('text');
  const ridesObjectPath = stagedAnimType === 'move' && moveSubType === 'objectPath';

  return (
    // 'scene', because this panel edits the selected object. The animation list
    // inside it claims 'animations' for its own subtree, and capture order puts
    // the inner claim last, so it wins where the two overlap.
    <Panel onContextMenu={(e) => e.preventDefault()} {...propertyFocus}>
      <PanelContent>
        {/* The inspector never scrolls sideways, so its rows have to lay
            themselves out into the width the panel actually has. */}
        <ScrollArea className="h-full" fitWidth>
          {!isAnimateMode ? (
            <div className="space-y-2 p-3">
              {!isMultiSelect && (
                <div className="">
                  <Label htmlFor="name" className="text-xs">Object Name</Label>
                  <Input
                    id="name"
                    type="text"
                    value={props.name || ''}
                    placeholder={selectedObject?.id}
                    onChange={(e) => handleChange('name', e.target.value)}
                    className="h-8"
                  />

                  {canConvertSvgObjectToShape(selectedObject) && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="mt-2 h-8 w-full justify-center gap-1.5 text-xs"
                      title="Replace the rasterized artwork with editable paths"
                      onClick={handleConvertSvgToShape}
                    >
                      <Shapes className="w-3.5 h-3.5" />
                      Convert to Shape
                    </Button>
                  )}
                </div>
              )}

              <div className="flex items-center justify-between py-1 pt-2">
                <Label htmlFor="display-toggle" className="text-xs">Visible</Label>
                <Switch
                  id="display-toggle"
                  checked={props.display !== false}
                  onCheckedChange={(checked) => handleChange('display', checked, DISCRETE_EDIT)}
                />
              </div>

              <Separator className='mt-2 mb-2' />

              {primaryType === 'audio' ? (
                <AudioSection
                  props={props}
                  allSameType={allSameType}
                  handleChange={handleChange}
                  handleBatchChange={handleBatchChange}
                  handleMediaStartOffsetChange={handleMediaStartOffsetChange}
                />
              ) : (
                <>
                  <TransformSection
                    props={props}
                    primaryType={primaryType}
                    isTextSelected={isTextSelected}
                    handleChange={handleChange}
                    handleBatchChange={handleBatchChange}
                  />

                  <ShapePathsSection
                    handleBatchChange={handleBatchChange}
                    props={props}
                    primaryType={primaryType}
                    selectedObjects={selectedObjects}
                    morphEditingAnimId={morphEditingAnimId}
                    activePathIndex={activePathIndex}
                    setActivePathIndex={setActivePathIndex}
                  />

                  <Separator className="my-4" />

                  <FillSection
                    handleBatchChange={handleBatchChange}
                    props={props}
                    primaryType={primaryType}
                    allSameType={allSameType}
                    selectedTypes={selectedTypes}
                    isTextSelected={isTextSelected}
                    selectedObject={selectedObject}
                    setActiveGradientObjId={setActiveGradientObjId}
                    handleChange={handleChange}
                  />

                  <BlendModeSection
                    props={props}
                    primaryType={primaryType}
                    handleChange={handleChange}
                  />

                  <SvgAttributesSection
                    props={props}
                    primaryType={primaryType}
                    allSameType={allSameType}
                    handleBatchChange={handleBatchChange}
                  />

                  <TextSection
                    props={props}
                    primaryType={primaryType}
                    allSameType={allSameType}
                    handleChange={handleChange}
                  />

                  <Separator className="my-4" />

                  <BlurSection
                    props={props}
                    primaryType={primaryType}
                    handleBatchChange={handleBatchChange}
                  />

                  <MediaSection
                    props={props}
                    primaryType={primaryType}
                    allSameType={allSameType}
                    handleChange={handleChange}
                    handleBatchChange={handleBatchChange}
                    handleMediaStartOffsetChange={handleMediaStartOffsetChange}
                  />

                  <Separator className="my-4" />

                  <StrokeSection
                    props={props}
                    primaryType={primaryType}
                    allSameType={allSameType}
                    handleChange={handleChange}
                    handleBatchChange={handleBatchChange}
                  />

                  <ShadowSection
                    props={props}
                    handleChange={handleChange}
                    handleBatchChange={handleBatchChange}
                  />

                  <MaskSection
                    props={props}
                    selectedTypes={selectedTypes}
                    handleChange={handleChange}
                    canMask={selectedObjects.length > 0
                      && selectedObjects.every(obj => canMask(objects, obj.id))}
                  />

                  <Separator className="my-4" />

                </>
              )}
            </div>
          ) : (
            <div className="space-y-6 p-3">
              <div className="space-y-5">
                <AnimationTypeSelect
                  in3D={selectedObjects.length > 0
                    && selectedObjects.every(o => o.props.perspectiveEnabled === true)}
                  selectedTypes={selectedTypes}
                  stagedAnimType={stagedAnimType}
                  setStagedAnimType={setStagedAnimType}
                />

                <AnimationTimingFields
                  animDuration={animDuration}
                  setAnimDuration={setAnimDuration}
                  animDelay={animDelay}
                  setAnimDelay={setAnimDelay}
                />

                {stagedAnimType === 'text' && (
                  // The same function twice: the staging form has no history, so
                  // there is nothing for the gesture split to distinguish.
                  <TextAnimationFields
                    value={stagedTextAnim}
                    onChange={setStagedTextAnim}
                    onCommit={setStagedTextAnim}
                  />
                )}

                {stagedAnimType === 'morph' && (
                  <div className="space-y-2 pt-1">
                    <div className="p-3 border rounded-md space-y-2">
                      <div className="flex items-center justify-between">
                        <Label className="text-xs">Morph Shape</Label>
                        <Button
                          variant={morphEditingAnimId === STAGING_MORPH_ID ? 'default' : 'secondary'}
                          size="sm"
                          className="h-7 text-xs"
                          onClick={handleToggleMorphStaging}
                        >
                          <Settings2 className="w-3.5 h-3.5 mr-1" />
                          {morphEditingAnimId === STAGING_MORPH_ID ? 'Finish' : 'Edit'}
                        </Button>
                      </div>
                    </div>
                  </div>
                )}

                <EasingControl
                  easingName={selectedEasing}
                  customEasing={stagedCustomEasing}
                  onChange={({ easingName, customEasing }) => {
                    setSelectedEasing(easingName);
                    if (customEasing) setStagedCustomEasing(customEasing);
                  }}
                />

                {isAnchorable(stagedAnimType) && (
                  <AnchorSelect value={stagedAnchor} onChange={setStagedAnchor} />
                )}

                {stagesInitialValue(stagedAnimType, moveSubType) && !ridesObjectPath && (
                  <div className="">
                    <div className="flex items-center justify-between">
                      <Label className="text-xs capitalize">Initial Value</Label>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 w-6 p-0 hover:bg-accent text-muted-foreground hover:text-foreground shrink-0"
                        onClick={() => setHasCustomStartOverride(!hasCustomStartOverride)}
                      >
                        {hasCustomStartOverride ? <Minus className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                      </Button>
                    </div>
                  </div>
                )}

                <Separator />

                <AnimationPathFields
                  stagedAnimType={stagedAnimType}
                  primaryType={primaryType}
                  stagedPoints={stagedPoints}
                  setStagedPoints={setStagedPoints}
                  updateStagedPoint={updateStagedPoint}
                  removeStagedPoint={removeStagedPoint}
                  stagedProps={stagedProps}
                  updateStagedProp={updateStagedProp}
                  stagedOrientation={stagedOrientation}
                  setStagedOrientation={setStagedOrientation}
                  stagedMotionBlur={stagedMotionBlur}
                  setStagedMotionBlur={setStagedMotionBlur}
                  stagedMotionBlurIntensity={stagedMotionBlurIntensity}
                  setStagedMotionBlurIntensity={setStagedMotionBlurIntensity}
                />

                <AnimationTargetFields
                  stagedAnimType={stagedAnimType}
                  props={props}
                  selectedObject={selectedObject}
                  hasCustomStartOverride={hasCustomStartOverride}
                  propertyAnimProps={propertyAnimProps}
                  updatePropertyAnimProp={updatePropertyAnimProp}
                  moveSubType={moveSubType}
                  setMoveSubType={setMoveSubType}
                  stagedObjectPath={stagedObjectPath}
                  setStagedObjectPath={setStagedObjectPath}
                  stagedOrientation={stagedOrientation}
                  setStagedOrientation={setStagedOrientation}
                  stagedMotionBlur={stagedMotionBlur}
                  setStagedMotionBlur={setStagedMotionBlur}
                  stagedMotionBlurIntensity={stagedMotionBlurIntensity}
                  setStagedMotionBlurIntensity={setStagedMotionBlurIntensity}
                  stagedPoints={stagedPoints}
                  setStagedPoints={setStagedPoints}
                  updateStagedPoint={updateStagedPoint}
                  removeStagedPoint={removeStagedPoint}
                  stagedProps={stagedProps}
                  updateStagedProp={updateStagedProp}
                  setActiveGradientObjId={setActiveGradientObjId}
                />

                <Button
                  onClick={handleAddStagedAnimation}
                  // Nothing to add when nothing applies: an audio track and
                  // a box have no animation in common, and the picker says so.
                  disabled={(ridesObjectPath && !stagedObjectPath)
                    || !isAnimTypeAvailableTo(stagedAnimType, selectedObjects)}
                  className="w-full gap-2 font-bold h-11"
                >
                  <Plus className="w-4 h-4" /> Add Animation
                </Button>
              </div>

              {objectAnimations.length > 0 && (
                <>
                  <Separator className="my-2" />
                  <h4 className="text-xs font-medium text-muted-foreground uppercase">
                    Animations ({objectAnimations.length})
                  </h4>

                  <AnimationList
                    objectAnimations={objectAnimations}
                    primaryType={primaryType}
                    selectedObject={selectedObject}
                    handleRemoveAnimation={handleRemoveAnimation}
                    updateAnimation={updateAnimation}
                    morphEditingAnimId={morphEditingAnimId}
                    startMorphEditing={startMorphEditing}
                    stopMorphEditing={stopMorphEditing}
                  />
                </>
              )}
            </div>
          )}
        </ScrollArea>
      </PanelContent >
    </Panel >
  );
}

/**
 * The inspector's two tabs are registered as separate dock panels, so the dock
 * tab strip is the only header they need — the panel no longer draws a second
 * one under it.
 *
 * Only the tab on top renders a body. Every registered panel stays mounted for
 * the life of the editor, and these two share the staging effects that seed
 * animation waypoints; letting both bodies run would seed them twice.
 */
export function PropertiesPanel() {
  return useIsPanelActive('properties') ? <PropertyPanelBody mode="properties" /> : null;
}

export function AnimatePanel() {
  const isActive = useIsPanelActive('animate');
  const setAnimationPanelOpen = useEditorStore((s) => s.setAnimationPanelOpen);

  // The canvas overlays — motion path handles and the ghost preview — key off
  // this flag, so it has to follow the tab actually being on top rather than a
  // separate notion of the panel being "open".
  useEffect(() => {
    if (isActive) {
      setAnimationPanelOpen(true);
      return () => setAnimationPanelOpen(false);
    } else {
      setAnimationPanelOpen(false);
    }
  }, [isActive, setAnimationPanelOpen]);

  return isActive ? <PropertyPanelBody mode="animate" /> : null;
}

/** Multi-selection count, shown in the dock strip beside the inspector tabs. */
export function PropertyPanelActions() {
  const selectedIds = useEditorStore((s) => s.selectedIds);
  if (selectedIds.length < 2) return null;
  return <PanelBadge className="mr-1">{selectedIds.length} selected</PanelBadge>;
}
