/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { Command } from '../Command';
import type { Animation } from '../Types';
import { useRuntimeStore } from '@/stores/runtimeStore';
import { useTimelineStore } from '@/stores/timelineStore';
import { cloneAnimation, cloneAnimationPatch } from './animationUtils';

/** Construction options for {@link UpdateAnimationCommand}. */
export interface UpdateAnimationOptions {
  /**
   * Whether consecutive updates to the same animation may collapse into one
   * undo step. A caller that emits a command per input event wants this; one
   * that commits once at the end of a gesture must pass false, or two separate
   * gestures made in quick succession would fold together.
   */
  coalesce?: boolean;
  /**
   * State to revert to, for a caller that already applied the change directly
   * to the runtime and is recording it after the fact.
   */
  previousState?: Partial<Animation>;
}

/**
 * Command for deleting an animation from the timeline.
 * Captures the full animation state (and its slot in the list) for restoration on undo.
 */
export class DeleteAnimationCommand implements Command {
  readonly description: string;
  private serializedAnimation: Animation | null = null;
  private animationIndex: number | null = null;

  constructor(
    private animationId: string,
  ) {
    this.description = `Delete animation ${animationId.slice(0, 8)}`;
  }

  execute(): void {
    const { runtime } = useRuntimeStore.getState();
    if (!runtime) return;

    const all = runtime.getAllAnimations();
    const index = all.findIndex(a => a.id === this.animationId);
    if (index !== -1) {
      this.animationIndex = index;
      this.serializedAnimation = cloneAnimation(all[index]);
    }

    runtime.removeAnimation(this.animationId);
    useRuntimeStore.getState().refreshAnimations();
    useTimelineStore.getState().syncAnimations(runtime.getAllAnimations());
  }

  undo(): void {
    if (!this.serializedAnimation) return;
    const { runtime } = useRuntimeStore.getState();
    if (!runtime) return;

    runtime.restoreAnimation(this.serializedAnimation, this.animationIndex ?? undefined);
    useRuntimeStore.getState().refreshAnimations();
    useTimelineStore.getState().syncAnimations(runtime.getAllAnimations());
  }
}

/**
 * Command for updating animation properties (delay, duration, easing, from/to, etc.)
 *
 * Consecutive updates to the same animation coalesce into a single undo step
 * (see `mergeWith`) so dragging a slider or a timeline clip doesn't bury the
 * history stack under one entry per pixel.
 */
export class UpdateAnimationCommand implements Command {
  readonly description: string;
  readonly coalesceKey?: string;
  private prevState: Partial<Animation> | null = null;

  constructor(
    private animationId: string,
    private updates: Partial<Animation>,
    options: UpdateAnimationOptions = {},
  ) {
    this.description = `Update animation ${animationId.slice(0, 8)}`;
    if (options.coalesce !== false) {
      // Keyed on the animation and the exact fields being written. The store
      // used to infer this from the description, which abbreviates the id and
      // so could not tell two animations apart reliably.
      const keys = Object.keys(updates).sort().join(',');
      this.coalesceKey = `anim:${animationId}:${keys}`;
    }
    // A caller that has already applied the change live supplies the values
    // from before it started, because by now the runtime no longer holds them.
    if (options.previousState) {
      this.prevState = cloneAnimationPatch(options.previousState);
    }
  }

  execute(): void {
    const { runtime } = useRuntimeStore.getState();
    if (!runtime) return;

    const anim = runtime.getAllAnimations().find(a => a.id === this.animationId);
    if (anim && !this.prevState) {
      const before: Partial<Animation> = {};
      for (const key of Object.keys(this.updates) as (keyof Animation)[]) {
        (before as Record<keyof Animation, unknown>)[key] = anim[key];
      }
      this.prevState = cloneAnimationPatch(before);
    }

    runtime.updateAnimation(this.animationId, this.updates);
    useRuntimeStore.getState().refreshAnimations();
    useRuntimeStore.getState().refreshObjects();
    useTimelineStore.getState().syncAnimations(runtime.getAllAnimations());
  }

  undo(): void {
    if (!this.prevState) return;
    const { runtime } = useRuntimeStore.getState();
    if (!runtime) return;

    runtime.updateAnimation(this.animationId, this.prevState);
    useRuntimeStore.getState().refreshAnimations();
    useRuntimeStore.getState().refreshObjects();
    useTimelineStore.getState().syncAnimations(runtime.getAllAnimations());
  }

  /**
   * Absorbs the immediately-preceding update to the same animation:
   * we keep the *older* command's "before" values (the true start of the gesture)
   * and the *newer* command's "after" values (where the gesture landed).
   */
  mergeWith(older: Command): boolean {
    if (!(older instanceof UpdateAnimationCommand)) return false;
    if (older.animationId !== this.animationId) return false;

    this.prevState = { ...this.prevState, ...older.prevState };
    this.updates = { ...older.updates, ...this.updates };
    return true;
  }
}
