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
import type { AnimationConfig, Animation } from '../Types';
import { useRuntimeStore } from '@/stores/runtimeStore';
import { useTimelineStore } from '@/stores/timelineStore';
import { cloneAnimation } from './animationUtils';

/**
 * Command for adding an animation to the timeline.
 * Stores the config used to create it, and a snapshot of the resulting animation
 * so it can be removed on undo and re-added (in its original slot) on redo.
 */
export class AddAnimationCommand implements Command {
  readonly description: string;
  private animationId: string | null = null;
  private animationIndex: number | null = null;
  private serializedAnimation: Animation | null = null;

  constructor(
    private config: AnimationConfig,
  ) {
    this.description = `Add animation to ${config.obj.id.slice(0, 8) || 'object'}`;
  }

  execute(): void {
    const { runtime } = useRuntimeStore.getState();
    if (!runtime) return;

    if (this.serializedAnimation) {
      // Re-add (redo case)
      runtime.restoreAnimation(this.serializedAnimation, this.animationIndex ?? undefined);
    } else {
      // First execution
      const added = runtime.add(this.config);
      this.animationId = added.id;
      this.serializedAnimation = cloneAnimation(added);
      this.animationIndex = runtime.getAllAnimations().findIndex(a => a.id === added.id);
    }

    useRuntimeStore.getState().refreshAnimations();
    useTimelineStore.getState().syncAnimations(runtime.getAllAnimations());
  }

  undo(): void {
    if (!this.animationId) return;
    const { runtime } = useRuntimeStore.getState();
    if (!runtime) return;

    // Capture the current state before removing (it may have been modified)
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
}
