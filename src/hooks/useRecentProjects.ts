/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useState, useEffect } from 'react';
import { grantRecentProject, showDialogWindow } from '@/lib/platform/tauri';
import { exists, readTextFile, rename } from '@tauri-apps/plugin-fs';
import { writeFileAtomically } from '@/lib/project/atomicWrite';
import {
  addProjectToRecents,
  readRecentProjects,
  writeRecentProjects,
} from '@/lib/project/recentProjects';
import { copyCandidatePath } from '@/lib/project/projectFile';
import { getProjectName } from '@/lib/core/utils';
import type { Project } from '@/types/project';

/**
 * How many names a duplicate will try before giving up.
 *
 * A bound rather than a loop: every candidate costs a filesystem check, and a
 * directory holding a hundred copies of one project is a sign something is
 * wrong rather than a case to keep serving.
 */
const MAX_COPY_ATTEMPTS = 100;

/**
 * The recents list as React state, for the launcher that renders it.
 *
 * The list itself lives in `@/lib/recentProjects`, so windows that only need to
 * record a project — the editor, after a save or a load — can do so without
 * holding a copy they never display.
 */
export function useRecentProjects() {
  const [recentProjects, setRecentProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    loadRecents();
  }, []);

  const loadRecents = async (): Promise<Project[]> => {
    try {
      setLoading(true);
      setError(null);
      const verified = await readRecentProjects();
      setRecentProjects(verified);
      return verified;
    } catch (err) {
      console.error('Error loading recent projects:', err);
      setError(err instanceof Error ? err.message : 'Failed to load recent projects');
      setRecentProjects([]);
      return [];
    } finally {
      setLoading(false);
    }
  };

  const addRecentProject = async (projectPath: string, projectName: string) => {
    // No caller acts on a recents list that would not write, so contain it here.
    try {
      setRecentProjects(await addProjectToRecents(projectPath, projectName));
    } catch (err) {
      console.error('Error adding recent project:', err);
    }
  };

  const removeRecentProject = async (projectPath: string) => {
    try {
      const updated = (await readRecentProjects()).filter((p) => p.path !== projectPath);
      setRecentProjects(updated);
      await writeRecentProjects(updated);
    } catch (err) {
      console.error('Error removing recent project:', err);
    }
  };

  const renameRecentProject = async (oldPath: string, newName: string): Promise<boolean> => {
    try {
      const trimmed = newName.trim();
      if (!trimmed) return false;

      // Check for invalid filename characters
      if (/[\\/:*?"<>|]/.test(trimmed)) {
        await showDialogWindow('Project name cannot contain any of the following characters: \\ / : * ? " < > |', 'warning');
        return false;
      }

      const currentRecents = await readRecentProjects();
      const projectIndex = currentRecents.findIndex((p) => p.path === oldPath);
      if (projectIndex === -1) return false;

      const oldProject = currentRecents[projectIndex];
      if (oldProject.name === trimmed) return true;

      // Opens the project's folder before anything reads or writes in it, and
      // tells us whether the project is still there. Without the first, a
      // project the host did not grant at startup failed at `exists` below —
      // and that throw landed in the outer catch, so the rename did nothing and
      // said nothing. Without the second, a project whose file has gone is
      // reported as a rename that failed rather than as a project that is gone,
      // and the entry stays in the list to be renamed again to no effect.
      if (!(await grantRecentProject(oldPath))) {
        await removeRecentProject(oldPath);
        await showDialogWindow(
          `"${oldProject.name}" is no longer at ${oldPath}, so it has been removed from your recent projects.`,
          'warning',
        );
        return false;
      }

      let newPath = oldProject.path;

      const lastSlash = Math.max(oldPath.lastIndexOf('/'), oldPath.lastIndexOf('\\'));
      if (lastSlash !== -1) {
        const dir = oldPath.substring(0, lastSlash);
        const filename = oldPath.substring(lastSlash + 1);
        const extIndex = filename.lastIndexOf('.');
        const ext = extIndex !== -1 ? filename.substring(extIndex) : '.mrp';
        const sep = oldPath.includes('\\') ? '\\' : '/';
        newPath = `${dir}${sep}${trimmed}${ext}`;
      }

      if (oldPath !== newPath) {
        if (await exists(newPath)) {
          await showDialogWindow(`A project file named "${trimmed}" already exists at that location.`, 'warning');
          return false;
        }
        try {
          await rename(oldPath, newPath);
        } catch (err) {
          console.error('Error renaming project file:', err);
          await showDialogWindow(`Failed to rename project file: ${err}`, 'error');
          return false;
        }
      }

      const updated = [...currentRecents];
      updated[projectIndex] = {
        ...oldProject,
        name: trimmed,
        path: newPath,
      };

      // The file has already moved. If the list does not follow it to disk,
      // the project is gone from Recents on the next launch — the path it still
      // names is not there any more. So the write comes first, and what the
      // user is shown follows it rather than announcing it first.
      try {
        await writeRecentProjects(updated);
      } catch (err) {
        console.error('Error recording the renamed project:', err);
        await showDialogWindow(
          'The project file was renamed, but the recents list could not be updated.',
          'error',
        );
        return false;
      }

      setRecentProjects(updated);
      return true;
    } catch (err) {
      console.error('Error renaming recent project:', err);
      return false;
    }
  };

  /**
   * Copies a project beside itself, and lists the copy.
   *
   * A copy rather than a save: the launcher holds no runtime, so there is
   * nothing to serialise — and copying the file is the more faithful answer
   * anyway, since it carries the project across exactly as it was last saved
   * whichever container form it was written in.
   *
   * Resolves with the new path, or null when nothing was written.
   */
  const duplicateRecentProject = async (sourcePath: string): Promise<string | null> => {
    try {
      // The whole of this — the free-name search, the read, the write beside it
      // — happens in the source project's own folder, so it is opened once here
      // rather than failing at whichever call reaches it first. There is
      // nothing to copy when the source has gone, and nothing left for the
      // entry to point at either.
      if (!(await grantRecentProject(sourcePath))) {
        await removeRecentProject(sourcePath);
        await showDialogWindow(
          `"${getProjectName(sourcePath)}" is no longer at ${sourcePath}, so it has been removed from your recent projects.`,
          'warning',
        );
        return null;
      }

      let target: string | null = null;
      for (let attempt = 1; attempt <= MAX_COPY_ATTEMPTS; attempt++) {
        const candidate = copyCandidatePath(sourcePath, attempt);
        if (!(await exists(candidate))) {
          target = candidate;
          break;
        }
      }

      if (!target) {
        await showDialogWindow(
          'There are already too many copies of this project in that folder.',
          'warning',
        );
        return null;
      }

      // Read and written as text because a project file is text in every form
      // it takes, so this carries it across without decoding it.
      await writeFileAtomically(target, await readTextFile(sourcePath));
      // Only now: the recents list drops entries whose file is not there, so a
      // copy listed before it exists would vanish on the next read.
      setRecentProjects(await addProjectToRecents(target, getProjectName(target)));
      return target;
    } catch (err) {
      console.error('Error duplicating project:', err);
      await showDialogWindow(`Failed to duplicate project: ${err}`, 'error');
      return null;
    }
  };

  const clearRecentProjects = async () => {
    try {
      setRecentProjects([]);
      await writeRecentProjects([]);
    } catch (err) {
      console.error('Error clearing recent projects:', err);
    }
  };

  return {
    recentProjects,
    loading,
    error,
    addRecentProject,
    removeRecentProject,
    renameRecentProject,
    duplicateRecentProject,
    clearRecentProjects,
    refreshRecentProjects: loadRecents,
  };
}
