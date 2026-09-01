/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useEffect, useState } from 'react';
import { ScrollArea } from '@/components/ui/scroll-area';
import { CustomEasingGraph } from './CustomEasingGraph';
import { EasingCurveThumb } from './EasingCurveThumb';
import {
  ArrowRight,
  Check,
  ChevronRight,
  CopyPlus,
  Pencil,
  Spline,
  Trash2,
  X,
} from 'lucide-react';
import { EASING_FUNCTIONS, type EasingName, type EasingPoints } from '@/lib/core/constants';
import { approximateBezierForEasing, getEasingFunction } from '@/lib/easing/easing';
import {
  defaultEasingCacheKey,
  easingPointsEqual,
  makeEasingDuplicateName,
  presetEasingCacheKey,
  type EasingPreset,
} from '@/lib/easing/easingPresets';
import { useEasingPresetStore } from '@/stores/easingPresetStore';
import { cn } from '@/lib/core/utils';

export interface EasingPickerProps {
  easingName: EasingName;
  customEasing: EasingPoints;
  onChange: (updates: { easingName: EasingName; customEasing?: EasingPoints }) => void;
  /** Called once a choice is final, so the surrounding popover can close. */
  onPicked: () => void;
  /** Lets the popover drop its own chrome while the graph is on screen. */
  onGraphOpenChange?: (open: boolean) => void;
}

/**
 * The curve open in the graph, and what saving it should do.
 *
 * A session started from a saved preset can overwrite it; one started from a
 * built-in easing or from the graph button has nothing to overwrite, so saving
 * can only ever create a new preset.
 */
interface EasingEditSession {
  points: EasingPoints;
  presetId: string | null;
  title: string;
  suggestedName: string;
}

const DEFAULT_EASING_NAMES = Object.keys(EASING_FUNCTIONS) as EasingName[];

export function EasingPicker({
  easingName,
  customEasing,
  onChange,
  onPicked,
  onGraphOpenChange,
}: EasingPickerProps) {
  const presets = useEasingPresetStore((state) => state.presets);
  const loadPresets = useEasingPresetStore((state) => state.loadPresets);
  const createPreset = useEasingPresetStore((state) => state.createPreset);
  const updatePreset = useEasingPresetStore((state) => state.updatePreset);
  const duplicatePreset = useEasingPresetStore((state) => state.duplicatePreset);
  const removePreset = useEasingPresetStore((state) => state.removePreset);
  // The store has set this on every failure path since it was written, with a
  // sentence composed for the user — and nothing had ever read it. A denied
  // data directory or a full disk showed an empty "Saved" section, a save
  // button that did nothing, and an explanation that reached only a devtools
  // console the release build does not open.
  const presetError = useEasingPresetStore((state) => state.error);

  const [session, setSession] = useState<EasingEditSession | null>(null);
  const [showDefaults, setShowDefaults] = useState(true);
  const [showSaved, setShowSaved] = useState(true);
  const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null);

  useEffect(() => {
    loadPresets();
  }, [loadPresets]);

  useEffect(() => {
    onGraphOpenChange?.(session !== null);
  }, [session, onGraphOpenChange]);

  const isCustom = easingName === 'custom';
  const presetNames = presets.map((preset) => preset.name);

  const openSession = (next: EasingEditSession) => {
    setSession(next);
    onChange({ easingName: 'custom', customEasing: next.points });
  };

  const editDefault = (name: EasingName) =>
    openSession({
      points: approximateBezierForEasing(name),
      presetId: null,
      title: name,
      suggestedName: `${name} custom`,
    });

  const editPreset = (preset: EasingPreset) =>
    openSession({
      points: preset.points,
      presetId: preset.id,
      title: preset.name,
      suggestedName: makeEasingDuplicateName(preset.name, presetNames),
    });

  const handleSaveAsPreset = async (name: string, points: EasingPoints) => {
    const created = await createPreset(name, points);
    if (!created) return;

    // Carry on editing the curve that was just saved, so a second change is an
    // update to it rather than the start of a third near-identical preset.
    setSession({
      points: created.points,
      presetId: created.id,
      title: created.name,
      suggestedName: makeEasingDuplicateName(created.name, [...presetNames, created.name]),
    });
  };

  const handleSaveChanges = async (points: EasingPoints) => {
    if (!session?.presetId) return;
    await updatePreset(session.presetId, { points });
  };

  const handleDelete = async (id: string) => {
    setConfirmingDelete(null);
    await removePreset(id);
  };

  if (session) {
    return (
      <CustomEasingGraph
        value={session.points}
        title={session.title}
        canSaveChanges={session.presetId !== null}
        suggestedName={session.suggestedName}
        onChange={(points) => {
          setSession((current) => (current ? { ...current, points } : current));
          onChange({ easingName: 'custom', customEasing: points });
        }}
        onSaveAsPreset={handleSaveAsPreset}
        onSaveChanges={handleSaveChanges}
        onClose={() => setSession(null)}
      />
    );
  }

  return (
    <div className="flex flex-col gap-1.5">
      <button
        className={cn(
          'flex w-full items-center justify-between gap-1.5 rounded-md px-2 py-2 text-left transition-colors cursor-pointer',
          isCustom ? 'bg-primary/15 text-primary' : 'hover:bg-accent/60'
        )}
        onClick={() =>
          openSession({
            points: customEasing,
            presetId: null,
            title: 'Custom',
            suggestedName: '',
          })
        }
      >
        <span className="flex items-center gap-1.5 text-xs font-semibold">
          <Spline className="h-3.5 w-3.5 text-primary" /> Custom Graph
        </span>
        <ArrowRight className="h-3.5 w-3.5 text-primary" />
      </button>

      <ScrollArea className="h-72 pr-2">
        <div className="flex flex-col gap-1">
          <SectionHeader
            label="Default presets"
            count={DEFAULT_EASING_NAMES.length}
            open={showDefaults}
            onToggle={() => setShowDefaults((open) => !open)}
          />

          {showDefaults && (
            <div className="grid grid-cols-2 gap-1.5 pb-1">
              {DEFAULT_EASING_NAMES.map((name) => (
                <EasingCard
                  key={name}
                  label={name}
                  cacheKey={defaultEasingCacheKey(name)}
                  sample={getEasingFunction(name)}
                  selected={!isCustom && easingName === name}
                  onSelect={() => {
                    onChange({ easingName: name });
                    onPicked();
                  }}
                  actions={[
                    {
                      icon: Pencil,
                      label: 'Start a new preset from this curve',
                      onClick: () => editDefault(name),
                    },
                  ]}
                />
              ))}
            </div>
          )}

          <SectionHeader
            label="Saved presets"
            count={presets.length}
            open={showSaved}
            onToggle={() => setShowSaved((open) => !open)}
          />

          {showSaved && presetError && (
            <p
              role="alert"
              className="px-2 pb-2 text-[11px] leading-relaxed text-destructive"
            >
              {presetError}
            </p>
          )}

          {showSaved && !presetError && presets.length === 0 && (
            <p className="px-2 pb-2 text-[11px] leading-relaxed text-muted-foreground">
              Nothing saved yet. Open the custom graph, shape a curve, and save it from the
              options menu.
            </p>
          )}

          {showSaved && presets.length > 0 && (
            <div className="grid grid-cols-2 gap-1.5 pb-1">
              {presets.map((preset) => (
                <EasingCard
                  key={preset.id}
                  label={preset.name}
                  cacheKey={presetEasingCacheKey(preset.id, preset.points)}
                  sample={getEasingFunction('custom', preset.points)}
                  selected={isCustom && easingPointsEqual(customEasing, preset.points)}
                  onSelect={() => {
                    onChange({ easingName: 'custom', customEasing: preset.points });
                    onPicked();
                  }}
                  actions={[
                    { icon: Pencil, label: 'Edit', onClick: () => editPreset(preset) },
                    {
                      icon: CopyPlus,
                      label: 'Duplicate',
                      onClick: () => duplicatePreset(preset.id),
                    },
                    {
                      icon: Trash2,
                      label: 'Delete',
                      destructive: true,
                      onClick: () => setConfirmingDelete(preset.id),
                    },
                  ]}
                  confirmDelete={confirmingDelete === preset.id}
                  onConfirmDelete={() => handleDelete(preset.id)}
                  onCancelDelete={() => setConfirmingDelete(null)}
                />
              ))}
            </div>
          )}
        </div>
      </ScrollArea>
    </div>
  );
}

interface SectionHeaderProps {
  label: string;
  count: number;
  open: boolean;
  onToggle: () => void;
}

function SectionHeader({ label, count, open, onToggle }: SectionHeaderProps) {
  return (
    <button
      className="flex w-full items-center gap-1 rounded px-1 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground transition-colors hover:text-foreground cursor-pointer"
      onClick={onToggle}
    >
      <ChevronRight className={cn('h-3 w-3 transition-transform', open && 'rotate-90')} />
      {label}
      <span className="ml-auto font-mono text-[10px] opacity-70">{count}</span>
    </button>
  );
}

interface EasingCardAction {
  icon: typeof Pencil;
  label: string;
  onClick: () => void;
  destructive?: boolean;
}

interface EasingCardProps {
  label: string;
  cacheKey: string;
  sample: (t: number) => number;
  selected: boolean;
  onSelect: () => void;
  actions: EasingCardAction[];
  confirmDelete?: boolean;
  onConfirmDelete?: () => void;
  onCancelDelete?: () => void;
}

/**
 * One curve in the grid.
 *
 * The row of actions sits beside the card's own button rather than inside it,
 * because a button nested in a button is neither valid markup nor reliably
 * clickable.
 */
function EasingCard({
  label,
  cacheKey,
  sample,
  selected,
  onSelect,
  actions,
  confirmDelete = false,
  onConfirmDelete,
  onCancelDelete,
}: EasingCardProps) {
  return (
    <div className="group relative">
      <button
        className={cn(
          'flex w-full flex-col gap-1 rounded-md border p-1.5 text-left transition-colors cursor-pointer',
          selected
            ? 'border-primary'
            : 'border-border/70 hover:border-primary/50'
        )}
        onClick={onSelect}
        title={label}
      >
        <EasingCurveThumb sample={sample} cacheKey={cacheKey} />
        <span
          className={cn(
            'truncate text-[10px] font-medium',
            selected ? 'text-primary' : 'text-foreground/80'
          )}
        >
          {label}
        </span>
      </button>

      {!confirmDelete && (
        <div className="absolute right-1 top-1 flex items-center gap-0.5 rounded bg-popover/95 p-0.5 opacity-0 shadow-sm transition-opacity group-hover:opacity-100 focus-within:opacity-100">
          {actions.map((action) => (
            <button
              key={action.label}
              className={cn(
                'rounded p-1 transition-colors cursor-pointer',
                action.destructive
                  ? 'text-muted-foreground hover:bg-destructive/15 hover:text-destructive'
                  : 'text-muted-foreground hover:bg-accent hover:text-foreground'
              )}
              title={action.label}
              onClick={action.onClick}
            >
              <action.icon className="h-3 w-3" />
            </button>
          ))}
        </div>
      )}

      {confirmDelete && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 rounded-md bg-popover/95 backdrop-blur-sm">
          <span className="text-[10px] font-medium text-foreground">Delete preset?</span>
          <div className="flex items-center gap-1">
            <button
              className="rounded p-1 text-destructive transition-colors hover:bg-destructive/15 cursor-pointer"
              title="Delete"
              onClick={onConfirmDelete}
            >
              <Check className="h-3.5 w-3.5" />
            </button>
            <button
              className="rounded p-1 text-muted-foreground transition-colors hover:bg-accent cursor-pointer"
              title="Keep"
              onClick={onCancelDelete}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
