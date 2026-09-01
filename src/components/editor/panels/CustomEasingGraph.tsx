/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useState, useRef, useEffect, useCallback } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NumberInput } from '@/components/ui/number-input';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  ArrowLeft,
  MoreHorizontal,
  RotateCcw,
  Copy,
  Check,
  ClipboardPaste,
  Save,
  Plus,
  AlertTriangle,
} from 'lucide-react';
import { DEFAULT_CUSTOM_EASING, type EasingPoints } from '@/lib/core/constants';
import {
  formatEasingCss,
  formatEasingValues,
  normalizeEasingPoints,
  parseEasingClipboard,
  MAX_EASING_PRESET_NAME_LENGTH,
} from '@/lib/easing/easingPresets';
import {
  easingGraphLayout,
  easingHandleToSvg,
  easingPointToSvg,
  pointerToEasingPoint,
  shouldCommitEasingDrag,
} from '@/lib/easing/easingGraphGeometry';
import { readSystemText, writeSystemText } from '@/lib/platform/systemClipboard';
import { cn } from '@/lib/core/utils';
import { commitNumber } from '@/lib/interaction/numericEntry';

export interface CustomEasingGraphProps {
  value?: EasingPoints;
  onChange?: (points: EasingPoints) => void;
  onClose?: () => void;
  className?: string;
  /** What the curve on screen is: a saved preset, or where it was started from. */
  title?: string;
  /** Whether the curve belongs to a saved preset that this can overwrite. */
  canSaveChanges?: boolean;
  /** Name offered when saving a new preset, so the field is rarely empty. */
  suggestedName?: string;
  onSaveAsPreset?: (name: string, points: EasingPoints) => Promise<void> | void;
  onSaveChanges?: (points: EasingPoints) => Promise<void> | void;
}

/** How long a menu keeps showing the outcome of a copy or a paste. */
const ACTION_FEEDBACK_MS = 1500;

type MenuView = 'actions' | 'naming';

type ActionOutcome = 'copied' | 'pasted' | 'saved' | 'paste-failed' | null;

const OUTCOME_MESSAGES: Record<Exclude<ActionOutcome, null>, string> = {
  copied: 'Copied to clipboard',
  pasted: 'Pasted from clipboard',
  saved: 'Preset saved',
  'paste-failed': 'No easing on the clipboard',
};

// Every size the widget is drawn at now comes from `easingGraphGeometry`,
// where the one relationship this widget rests on can be checked: the band the
// editor accepts a value in has to be the band it can draw a handle in, and
// those are two separate equations. They parted once, and the handle pinned at
// the edge while the value went on moving out of sight.

export function CustomEasingGraph({
  value = DEFAULT_CUSTOM_EASING,
  onChange,
  onClose,
  className,
  title = 'Custom',
  canSaveChanges = false,
  suggestedName = '',
  onSaveAsPreset,
  onSaveChanges,
}: CustomEasingGraphProps) {
  const [points, setPoints] = useState<EasingPoints>(value);
  const [committedPoints, setCommittedPoints] = useState<EasingPoints>(value);
  const [showMenu, setShowMenu] = useState(false);
  const [menuView, setMenuView] = useState<MenuView>('actions');
  const [presetName, setPresetName] = useState(suggestedName);
  const [outcome, setOutcome] = useState<ActionOutcome>(null);
  const [activeHandle, setActiveHandle] = useState<'p1' | 'p2' | null>(null);
  /**
   * The curve as it stood when the handle was grabbed.
   *
   * Release used to call `onChange` whatever had happened in between, so a
   * press and release on a handle — a click, with no drag at all — wrote to the
   * document and put an entry on the undo stack for a change nobody made.
   */
  const grabbedPointsRef = useRef<EasingPoints>(value);

  /** Recomputed whenever the window changes, so the panel always fits it. */
  const [layout, setLayout] = useState(
    () => easingGraphLayout(typeof window === 'undefined' ? 0 : window.innerHeight),
  );

  useEffect(() => {
    let frameId = 0;
    let lastHeight = typeof window === 'undefined' ? 0 : window.innerHeight;

    const onResize = () => {
      if (frameId) return;
      frameId = requestAnimationFrame(() => {
        frameId = 0;
        const h = window.innerHeight;
        if (h !== lastHeight) {
          lastHeight = h;
          setLayout(easingGraphLayout(h));
        }
      });
    };

    window.addEventListener('resize', onResize);
    return () => {
      if (frameId) cancelAnimationFrame(frameId);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  /**
   * The same layout, where the pointer handler can reach it.
   *
   * That handler is registered once per drag and would otherwise map against
   * whatever size the graph was when the drag began.
   */
  const layoutRef = useRef(layout);
  layoutRef.current = layout;



  const graphRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const latestPointsRef = useRef<EasingPoints>(value);

  useEffect(() => {
    latestPointsRef.current = points;
  }, [points]);

  useEffect(() => {
    setPoints(value);
    setCommittedPoints(value);
    latestPointsRef.current = value;
  }, [value]);

  useEffect(() => {
    setPresetName(suggestedName);
  }, [suggestedName]);

  const [x1, y1, x2, y2] = points;

  const closeMenu = () => {
    setShowMenu(false);
    setMenuView('actions');
  };

  // Immediate commit for numeric inputs & menu actions
  const commitPoints = useCallback((newPoints: EasingPoints) => {
    const rounded = normalizeEasingPoints(newPoints);
    setPoints(rounded);
    setCommittedPoints(rounded);
    latestPointsRef.current = rounded;
    onChange?.(rounded);
  }, [onChange]);

  // Live visual update during dragging (does not update preview animation until drag end)
  const updatePointsLive = useCallback((newPoints: EasingPoints) => {
    const rounded = normalizeEasingPoints(newPoints);
    setPoints(rounded);
    latestPointsRef.current = rounded;
  }, []);

  useEffect(() => {
    if (!showMenu) return;
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      // The trigger is excluded so that its own click toggles the menu shut
      // instead of this closing it first and the click reopening it.
      if (menuRef.current?.contains(target) || menuTriggerRef.current?.contains(target)) return;
      closeMenu();
    };
    window.addEventListener('mousedown', handleClickOutside);
    return () => window.removeEventListener('mousedown', handleClickOutside);
  }, [showMenu]);

  useEffect(() => {
    if (!outcome) return;
    const timer = setTimeout(() => setOutcome(null), ACTION_FEEDBACK_MS);
    return () => clearTimeout(timer);
  }, [outcome]);

  useEffect(() => {
    if (!activeHandle) return;

    const handleWindowPointerMove = (e: PointerEvent) => {
      if (!graphRef.current) return;
      const rect = graphRef.current.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;

      // Unclamped: `updatePointsLive` normalises, and doing it here as well
      // made a third copy of the same band. The band that matters is the one
      // the geometry module guarantees the handle can be drawn in.
      const { x: normX, y: normY } = pointerToEasingPoint(layoutRef.current, px, py);

      const [curX1, curY1, curX2, curY2] = latestPointsRef.current;

      if (activeHandle === 'p1') {
        updatePointsLive([normX, normY, curX2, curY2]);
      } else if (activeHandle === 'p2') {
        updatePointsLive([curX1, curY1, normX, normY]);
      }
    };

    const handleWindowPointerUp = () => {
      setActiveHandle(null);
      // Update preview animation and parent runtime ONLY when user finishes dragging!
      const finalPoints = latestPointsRef.current;
      setCommittedPoints(finalPoints);

      // Compared against the curve rather than against pointer travel: a drag
      // that wanders and comes back to exactly where it started is equally not
      // a change, and should not be recorded as one either.
      if (!shouldCommitEasingDrag(grabbedPointsRef.current, finalPoints)) return;
      onChange?.(finalPoints);
    };

    window.addEventListener('pointermove', handleWindowPointerMove);
    window.addEventListener('pointerup', handleWindowPointerUp);
    return () => {
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('pointerup', handleWindowPointerUp);
    };
  }, [activeHandle, updatePointsLive, onChange]);

  const cssString = formatEasingCss(points);
  const committedCssString = formatEasingCss(committedPoints);

  const handleCopy = async (text: string) => {
    // Only report success once the clipboard write actually landed.
    const written = await writeSystemText(text);
    if (written) setOutcome('copied');
    closeMenu();
  };

  /** Replace the curve with whatever easing the clipboard is holding. */
  const handlePaste = async () => {
    const { text } = await readSystemText();
    const pasted = text ? parseEasingClipboard(text) : null;

    if (!pasted) {
      setOutcome('paste-failed');
      closeMenu();
      return;
    }

    commitPoints(pasted);
    setOutcome('pasted');
    closeMenu();
  };

  const handleSaveChanges = async () => {
    await onSaveChanges?.(latestPointsRef.current);
    setOutcome('saved');
    closeMenu();
  };

  const handleSaveAsPreset = async () => {
    const name = presetName.trim();
    if (!name) return;

    await onSaveAsPreset?.(name, latestPointsRef.current);
    setOutcome('saved');
    closeMenu();
  };

  const { boxX0, boxY0, graphWidth: width, graphHeight: height } = layout;
  // The box is square, so these are the same number under the two names the
  // drawing code below already uses.
  const boxWidth = layout.boxSize;
  const boxHeight = layout.boxSize;

  // The curve is drawn where the values actually are — a legacy curve stored
  // under a wider bound is drawn off the plot and clipped by the frame — while
  // the grabbable circle is pulled back to where it can be caught.
  const svgP0 = easingPointToSvg(layout, 0, 0);
  const svgP1Raw = easingPointToSvg(layout, x1, y1);
  const svgP2Raw = easingPointToSvg(layout, x2, y2);
  const svgP3 = easingPointToSvg(layout, 1, 1);

  const svgP1Handle = easingHandleToSvg(layout, x1, y1);
  const svgP2Handle = easingHandleToSvg(layout, x2, y2);

  const curvePathD = `M ${svgP0.x},${svgP0.y} C ${svgP1Raw.x},${svgP1Raw.y} ${svgP2Raw.x},${svgP2Raw.y} ${svgP3.x},${svgP3.y}`;

  return (
    // The panel is capped and its body scrolls as the last resort. The graph
    // sizes itself to the room below it, but a popover opened near the bottom
    // of a short window can still run out — and a panel the user can scroll is
    // better than one whose buttons are off the screen.
    //
    // The scrolling is the app's own scrollbar, so the padding sits on the body
    // rather than on the frame: that leaves the bar its own gutter at the panel
    // edge, and keeps the content box exactly the width `PANEL_INSET` assumes.
    <div
      className={cn("relative flex max-h-[88vh] flex-col overflow-hidden bg-card/95 backdrop-blur-md rounded-xl border border-white/10 shadow-2xl select-none text-foreground", className)}
      // From the same constant the graph's width is derived from, so the plot
      // can never be wider than the panel that has to clip it.
      style={{ width: `${layout.panelWidth}px` }}
    >
      <ScrollArea className="min-h-0" fitWidth>
        <div className="flex flex-col gap-3 p-3">
          <div className="flex items-center justify-between pb-1 border-b border-white/10">
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-muted-foreground hover:text-foreground"
              onClick={onClose}
              title="Back"
            >
              <ArrowLeft className="w-4 h-4" />
            </Button>

            <span className="text-xs font-semibold tracking-wide uppercase text-foreground truncate px-1" title={title}>
              {title}
            </span>

            <Button
              ref={menuTriggerRef}
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-muted-foreground hover:text-foreground relative"
              onClick={() => (showMenu ? closeMenu() : setShowMenu(true))}
              title="Options"
            >
              <MoreHorizontal className="w-4 h-4" />
            </Button>
          </div>

          {/* `shrink-0` is what makes the cap scroll rather than squeeze. A flex
              child shrinks by default, and this frame clips, so under the cap the
              graph was cropped off at the bottom rather than being reachable. */}
          <div className="relative shrink-0 flex flex-col items-center justify-center p-1 rounded-lg bg-background/90 border border-white/5 shadow-inner overflow-hidden">
            <div
              ref={graphRef}
              className="relative cursor-crosshair touch-none overflow-hidden"
              style={{ width: `${width}px`, height: `${height}px` }}
            >
              <svg
                width={width}
                height={height}
                className="overflow-hidden"
              >
                {/* Unit Square Box [0,0] -> [1,1] */}
                <rect
                  x={boxX0}
                  y={boxY0 - boxHeight}
                  width={boxWidth}
                  height={boxHeight}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1"
                  className="text-white/15"
                />

                <line x1={boxX0} y1={boxY0 - boxHeight * 0.5} x2={boxX0 + boxWidth} y2={boxY0 - boxHeight * 0.5} stroke="currentColor" strokeDasharray="2 2" className="text-white/10" />
                <line x1={boxX0 + boxWidth * 0.5} y1={boxY0 - boxHeight} x2={boxX0 + boxWidth * 0.5} y2={boxY0} stroke="currentColor" strokeDasharray="2 2" className="text-white/10" />

                {/* Diagonal Linear Baseline */}
                <line
                  x1={svgP0.x}
                  y1={svgP0.y}
                  x2={svgP3.x}
                  y2={svgP3.y}
                  stroke="currentColor"
                  strokeWidth="1"
                  strokeDasharray="4 4"
                  className="text-white/20"
                />

                <line
                  x1={svgP0.x}
                  y1={svgP0.y}
                  x2={svgP1Handle.x}
                  y2={svgP1Handle.y}
                  stroke="currentColor"
                  strokeWidth="1.5"
                  className="text-primary/70"
                />
                <line
                  x1={svgP3.x}
                  y1={svgP3.y}
                  x2={svgP2Handle.x}
                  y2={svgP2Handle.y}
                  stroke="currentColor"
                  strokeWidth="1.5"
                  className="text-primary/70"
                />

                <path
                  d={curvePathD}
                  fill="none"
                  stroke="#0392fd"
                  strokeWidth="3.5"
                  strokeLinecap="round"
                />

                <circle cx={svgP0.x} cy={svgP0.y} r="3.5" fill="white" />
                <circle cx={svgP3.x} cy={svgP3.y} r="3.5" fill="white" />

                {/* Handle P1 Node */}
                <g
                  transform={`translate(${svgP1Handle.x}, ${svgP1Handle.y})`}
                  className="cursor-grab active:cursor-grabbing"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    grabbedPointsRef.current = latestPointsRef.current;
                    setActiveHandle('p1');
                  }}
                >
                  <circle r="14" fill="transparent" />
                  <circle r="6.5" className="fill-primary stroke-white stroke-2 shadow-lg" />
                  {activeHandle === 'p1' && (
                    <circle r="10" className="fill-none stroke-primary stroke-2 animate-ping opacity-75" />
                  )}
                </g>

                {/* Handle P2 Node */}
                <g
                  transform={`translate(${svgP2Handle.x}, ${svgP2Handle.y})`}
                  className="cursor-grab active:cursor-grabbing"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    grabbedPointsRef.current = latestPointsRef.current;
                    setActiveHandle('p2');
                  }}
                >
                  <circle r="14" fill="transparent" />
                  <circle r="6.5" className="fill-primary stroke-white stroke-2 shadow-lg" />
                  {activeHandle === 'p2' && (
                    <circle r="10" className="fill-none stroke-primary stroke-2 animate-ping opacity-75" />
                  )}
                </g>
              </svg>
            </div>
          </div>

          {outcome && (
            <div
              className={cn(
                "flex items-center gap-1.5 px-2 py-1 rounded text-[11px]",
                outcome === 'paste-failed'
                  ? "bg-destructive/15 text-destructive"
                  : "bg-primary/10 text-primary"
              )}
            >
              {outcome === 'paste-failed'
                ? <AlertTriangle className="w-3 h-3" />
                : <Check className="w-3 h-3" />}
              {OUTCOME_MESSAGES[outcome]}
            </div>
          )}

          {/* Minimal Easing Preview Render (Only updates when drag finishes) */}
          <div className="flex flex-col gap-1 px-1 py-1 border-t border-white/10 pt-2">
            <div className="flex items-center justify-between text-xs text-muted-foreground font-medium">
              <span>Preview</span>
            </div>
            <div className="relative h-2.5 w-full bg-background/80 rounded-full overflow-hidden border border-white/10">
              <div
                key={committedCssString}
                className="absolute top-0.5 bottom-0.5 w-2 bg-primary rounded-full shadow-sm"
                style={{
                  animation: `custom-easing-preview 2s infinite ease-in-out`,
                  animationTimingFunction: committedCssString,
                }}
              />
            </div>
          </div>

          <div className="flex flex-col gap-2 pt-1 border-t border-white/10 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground font-medium text-xs">Start</span>
              <div className="flex items-center gap-2">
                <NumberInput
                  type="number"
                  step="0.01"
                  min="0"
                  max="1"
                  value={x1}
                  onChange={(e) => commitNumber(e.target.value, v => commitPoints([v, y1, x2, y2]))}
                  className="w-16 h-7 text-right text-xs font-bold"
                />
                <NumberInput
                  type="number"
                  step="0.01"
                  value={y1}
                  onChange={(e) => commitNumber(e.target.value, v => commitPoints([x1, v, x2, y2]))}
                  className="w-16 h-7 text-right text-xs font-bold"
                />
              </div>
            </div>

            <div className="flex items-center justify-between">
              <span className="text-muted-foreground font-medium text-xs">End</span>
              <div className="flex items-center gap-2">
                <NumberInput
                  type="number"
                  step="0.01"
                  min="0"
                  max="1"
                  value={x2}
                  onChange={(e) => commitNumber(e.target.value, v => commitPoints([x1, y1, v, y2]))}
                  className="w-16 h-7 text-right text-xs font-bold"
                />
                <NumberInput
                  type="number"
                  step="0.01"
                  value={y2}
                  onChange={(e) => commitNumber(e.target.value, v => commitPoints([x1, y1, x2, v]))}
                  className="w-16 h-7 text-right text-xs font-bold"
                />
              </div>
            </div>
          </div>
        </div>
      </ScrollArea>

      {/* Header Options Dropdown Menu Overlay. Outside the scrolling body, or
          the viewport clips it and it slides away with the content it is
          anchored under. It is positioned against the panel either way. */}
      {showMenu && (
        <div
          ref={menuRef}
          className="absolute right-3 top-10 w-52 bg-card border border-white/10 rounded-lg shadow-2xl z-50 p-1 flex flex-col gap-0.5 text-xs animate-in fade-in-0 zoom-in-95 duration-100"
        >
          {menuView === 'naming' ? (
            <div className="flex flex-col gap-2 p-1.5">
              <span className="text-[10px] font-semibold text-muted-foreground uppercase">
                Name this easing
              </span>
              <Input
                autoFocus
                value={presetName}
                maxLength={MAX_EASING_PRESET_NAME_LENGTH}
                placeholder="Soft pop"
                onChange={(e) => setPresetName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSaveAsPreset();
                  if (e.key === 'Escape') {
                    // Escape belongs to the naming step here; left to bubble it
                    // would close the whole picker and lose the curve.
                    e.stopPropagation();
                    setMenuView('actions');
                  }
                }}
              />
              <div className="flex items-center justify-end gap-1.5">
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  onClick={() => setMenuView('actions')}
                >
                  Cancel
                </Button>
                <Button
                  size="sm"
                  className="h-7 px-2.5 text-xs"
                  disabled={!presetName.trim()}
                  onClick={handleSaveAsPreset}
                >
                  Save
                </Button>
              </div>
            </div>
          ) : (
            <>
              <button
                className="flex items-center gap-1.5 w-full px-2 py-1.5 rounded hover:bg-muted/50 text-left text-xs cursor-pointer"
                onClick={() => handleCopy(formatEasingValues(points))}
              >
                <Copy className="w-3 h-3 text-muted-foreground" />
                Copy easing
              </button>
              <button
                className="flex items-center gap-1.5 w-full px-2 py-1.5 rounded hover:bg-muted/50 text-left text-xs cursor-pointer"
                onClick={() => handleCopy(cssString)}
              >
                <Copy className="w-3 h-3 text-muted-foreground" />
                Copy as CSS
              </button>
              <button
                className="flex items-center gap-1.5 w-full px-2 py-1.5 rounded hover:bg-muted/50 text-left text-xs cursor-pointer"
                onClick={handlePaste}
              >
                <ClipboardPaste className="w-3 h-3 text-muted-foreground" />
                Paste easing
              </button>

              <div className="h-px bg-white/10 my-1" />

              {canSaveChanges && onSaveChanges && (
                <button
                  className="flex items-center gap-1.5 w-full px-2 py-1.5 rounded hover:bg-muted/50 text-left text-xs cursor-pointer"
                  onClick={handleSaveChanges}
                >
                  <Save className="w-3 h-3 text-muted-foreground" />
                  Save changes
                </button>
              )}
              {onSaveAsPreset && (
                <button
                  className="flex items-center gap-1.5 w-full px-2 py-1.5 rounded hover:bg-muted/50 text-left text-xs cursor-pointer"
                  onClick={() => setMenuView('naming')}
                >
                  <Plus className="w-3 h-3 text-muted-foreground" />
                  Save as new preset
                </button>
              )}

              <div className="h-px bg-white/10 my-1" />
              <button
                className="flex items-center gap-1.5 w-full px-2 py-1.5 rounded hover:bg-muted/50 text-left text-xs text-muted-foreground cursor-pointer"
                onClick={() => {
                  commitPoints(DEFAULT_CUSTOM_EASING);
                  closeMenu();
                }}
              >
                <RotateCcw className="w-3 h-3" /> Reset Curve
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
