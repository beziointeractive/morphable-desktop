/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { create } from 'zustand';
import type { Point } from '@/engine/Types';
import type { ProjectView } from '@/types/project';

/**
 * What the canvas is framing, for anything outside the canvas.
 *
 * `EditorLayer` keeps the live viewport in a ref, because the pointer handlers
 * cannot wait a frame for React to commit. This is a mirror of the part of it
 * that means something elsewhere: the project writer needs the framing at save
 * time, and the project reader needs somewhere to leave a framing for the canvas
 * to pick up. Neither can reach into the component.
 *
 * The container's size and the fitted scale are deliberately absent — they are
 * facts about one window on one machine, and the point of storing a centre
 * rather than a position is that it does not depend on either.
 */
interface ViewportStore {
    /** The workspace point at the centre of the canvas. */
    center: Point;
    /** The user's zoom multiplier, on top of the fit-to-container scale. */
    zoom: number;
    /**
     * A framing from a project file that the canvas has not adopted yet.
     *
     * Set by a load and cleared by the canvas once it has laid itself out. A
     * loaded project always sets one, even when the file said nothing about the
     * view, so that opening a second project re-fits rather than inheriting
     * wherever the first one had been panned to.
     */
    pending: ProjectView | null;

    /** Records where the canvas is now. Called as the user pans and zooms. */
    report: (center: Point, zoom: number) => void;
    /** Hands the canvas a framing to adopt on its next layout. */
    restore: (view: ProjectView) => void;
    clearPending: () => void;
}

export const useViewportStore = create<ViewportStore>((set) => ({
    center: { x: 0, y: 0 },
    zoom: 1,
    pending: null,

    report: (center: Point, zoom: number) => set({ center, zoom }),
    restore: (view: ProjectView) => set({ pending: view }),
    clearPending: () => set({ pending: null }),
}));
