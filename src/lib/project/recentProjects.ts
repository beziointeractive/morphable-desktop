/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { exists } from '@tauri-apps/plugin-fs';
import { loadRecentProjects, saveRecentProjects, sendToWindow } from '@/lib/platform/tauri';
import { getProjectName } from '@/lib/core/utils';
import type { Project } from '@/types/project';
import { MAX_RECENT_PROJECTS, parseRecentProjects } from './recentProjectsFile';
import { WINDOW_EVENTS, WINDOW_LABELS } from '../core/constants';

export { MAX_RECENT_PROJECTS };

/**
 * The recents list as it stands on disk, minus any project this session can see
 * is gone.
 *
 * The pruning is **not** persisted, and that is the whole of the fix. It used
 * to be, so a launcher opened with the USB stick unplugged, or the network
 * share unreachable, wrote a list with every project on that volume deleted —
 * and plugging the stick back in did not bring them back, because the file no
 * longer named them. A verification pass produces a view, not a version. The
 * file changes when the user changes it: opens a project, renames one,
 * duplicates one, removes one, clears the list.
 */
export async function readRecentProjects(): Promise<Project[]> {
  const stored = parseRecentProjects(await loadRecentProjects());

  const verified: Project[] = [];
  for (const project of stored) {
    if (await stillReachable(project.path)) verified.push(project);
  }
  return verified;
}

/**
 * Whether a project's file can be seen from here.
 *
 * A check that throws is "unknown", not "gone". `exists` rejects for a path
 * outside the scope this session has granted, which after the filesystem scope
 * was narrowed is every project the host did not open at startup — so treating
 * a rejection as absence would hide exactly the projects the list is for.
 */
async function stillReachable(path: string): Promise<boolean> {
  try {
    return await exists(path);
  } catch {
    return true;
  }
}

export async function writeRecentProjects(projects: Project[]): Promise<void> {
  await saveRecentProjects(JSON.stringify(projects, null, 2));
}

/**
 * Moves a project to the head of the recents list, adding it if it is new.
 *
 * Deduplication is by path, so re-registering a project the list already holds
 * is safe and simply refreshes its position and timestamp.
 */
export async function addProjectToRecents(path: string, name: string): Promise<Project[]> {
  const current = await readRecentProjects();

  const entry: Project = {
    path,
    name,
    lastOpened: new Date().toISOString(),
  };

  const updated = [entry, ...current.filter((p) => p.path !== path)].slice(0, MAX_RECENT_PROJECTS);
  await writeRecentProjects(updated);
  return updated;
}

/**
 * Records a project the editor has just opened or saved, and tells the launcher
 * to re-read the list so it shows there without a restart.
 *
 * Called for every route a project can reach the editor by — the open dialog,
 * a save to a new file, and a document the shell asked the application to open
 * — so that none of them can leave the list stale. Failures are contained: no
 * caller can do anything useful about a recents list that would not write, and
 * the project itself is open regardless.
 */
export async function registerOpenedProject(path: string): Promise<void> {
  try {
    await addProjectToRecents(path, getProjectName(path));
  } catch (error) {
    console.error('Failed to record recent project:', error);
    return;
  }

  // Its own branch, because it fails for an ordinary reason and the write above
  // has already succeeded by then. Opening a document from the shell closes the
  // launcher, so every project opened in that session finds no window to tell —
  // and one `catch` around both reported that as a failure to record the
  // project, which had just been recorded.
  try {
    await sendToWindow(WINDOW_LABELS.launcher, WINDOW_EVENTS.refreshProjects, {});
  } catch {
    console.debug('Launcher is not open; its list will be read fresh next time.');
  }
}
