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
import { DEFAULT_PROJECT_SETTINGS, type ProjectSettings } from '@/types/project';
import { normaliseProjectSettings } from '@/lib/project/projectSettings';

/**
 * The parts of the document this build did not recognise, kept for the save.
 *
 * Two bags, because two blocks are composed fresh on every save out of live
 * editor state rather than copied through from the file — so reading them
 * tolerantly is not enough on its own, and whatever was not recognised has to
 * be set aside and spread back underneath.
 *
 * Settings need no entry here: `normaliseProjectSettings` carries its own
 * leftovers, and what it returns is what the writer emits.
 */
export interface CarriedOverFields {
    /** Blocks beside `scene`, `settings` and `view` at the top of the document. */
    document: Record<string, unknown>;
    /** Fields inside `view`. */
    view: Record<string, unknown>;
}

const NOTHING_CARRIED: CarriedOverFields = { document: {}, view: {} };

interface ProjectStore {
    /**
     * Complete and in range, whatever the project file said.
     *
     * `ProjectSettings` marks the fields added after the first release optional,
     * because that is the shape a *file* may have. This is not that shape: every
     * value reaching the store goes through `normaliseProjectSettings` first, so
     * readers can use a setting without restating its default.
     */
    projectSettings: Required<ProjectSettings>;
    currentProjectPath: string | null;
    /**
     * Whether the project holds edits that are not on disk.
     *
     * Set by every path that changes the document — the command stack, the
     * scene mutators that deliberately bypass it, and project settings — and
     * cleared only by a write or a load. The window title reads it to mark an
     * unsaved project, so a false negative here silently tells the user their
     * work is safe when it is not; anything that touches the document should
     * mark it rather than assume some other layer will.
     */
    isDirty: boolean;
    /**
     * What the open document carried that this build has no reader for.
     *
     * Empty for a document written by this build or an older one, which is why
     * it costs nothing until a newer build has written something.
     */
    carriedOver: CarriedOverFields;

    setProjectSettings: (settings: Partial<ProjectSettings> | undefined) => void;
    setCurrentProjectPath: (path: string | null) => void;
    /** Replaced on every load, so one project's leftovers cannot reach another's file. */
    setCarriedOver: (fields: CarriedOverFields) => void;
    resetProjectSettings: () => void;
    fetchProjectSettings: () => Required<ProjectSettings>;
    /** Records that the document has diverged from the file on disk. */
    markDirty: () => void;
    /** Records that the document and the file on disk now agree. */
    markSaved: () => void;
}

export const useProjectStore = create<ProjectStore>((set, get) => ({
    projectSettings: { ...DEFAULT_PROJECT_SETTINGS },
    currentProjectPath: null,
    isDirty: false,
    carriedOver: NOTHING_CARRIED,
    setProjectSettings(updates: Partial<ProjectSettings> | undefined) {
        // Normalised here rather than at each caller so every route in is
        // covered by construction — the file load, the settings window's event,
        // and the toolbar toggles. Normalising at the boundaries instead is the
        // arrangement that let a partial text animation spec reach a card.
        //
        // Settings are written into the project file, so changing one is an
        // unsaved edit. A load also comes through here and would mark the fresh
        // project dirty, which is why loading clears the flag once it is done.
        set({ projectSettings: normaliseProjectSettings(updates), isDirty: true });
    },
    setCurrentProjectPath(path: string | null) {
        set({ currentProjectPath: path });
    },
    setCarriedOver(fields: CarriedOverFields) {
        set({ carriedOver: fields });
    },
    resetProjectSettings() {
        set({ projectSettings: { ...DEFAULT_PROJECT_SETTINGS } });
    },
    fetchProjectSettings() {
        const { projectSettings } = get();
        return projectSettings;
    },
    markDirty() {
        if (!get().isDirty) set({ isDirty: true });
    },
    markSaved() {
        if (get().isDirty) set({ isDirty: false });
    }
}));