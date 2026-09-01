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
import { useRuntimeStore } from '../../stores/runtimeStore';

export class ReorderObjectsCommand implements Command {
  readonly description: string = 'Reorder Layers';
  private prevOrder: string[];
  private newOrder: string[];

  constructor(prevOrder: string[], newOrder: string[]) {
    this.prevOrder = prevOrder;
    this.newOrder = newOrder;
  }

  execute(): void {
    const runtime = useRuntimeStore.getState().runtime;
    if (runtime) {
      runtime.setObjectsOrder(this.newOrder);
      useRuntimeStore.getState().refreshObjects();
    }
  }

  undo(): void {
    const runtime = useRuntimeStore.getState().runtime;
    if (runtime) {
      runtime.setObjectsOrder(this.prevOrder);
      useRuntimeStore.getState().refreshObjects();
    }
  }
}
