/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { AspectRatio } from "@/lib/core/constants";
import type { Point } from "@/engine/Types";
import type { EditorMode } from "./editor";

export interface Project {
  path: string;
  name: string;
  lastOpened: string;
  thumbnail?: string;
}

export interface AppSettings {
  theme: 'dark' | 'light';
  autoSave: boolean;
  autoSaveInterval: number;
  language: string;
}

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'dark',
  autoSave: true,
  autoSaveInterval: 300000, // 5 minutes
  language: 'en',
};

export interface ProjectSettings {
  defaultFPS: number;
  defaultDuration: number;
  aspectRatio: AspectRatio;
  gridSnap: boolean;
  gridSize: number;
  showGrid: boolean;
  showGhostPreview: boolean;
  showSnapGuides?: boolean;
  /** Fill of the canvas itself — what the exported video is composited over. */
  backgroundColor: string;
  /**
   * Fill of the area around the canvas.
   *
   * Editor furniture rather than part of the render, but it belongs to the
   * project because the right shade depends on what is being made: dark artwork
   * disappears against a dark surround.
   */
  workspaceColor?: string;
  gridColor?: string;
  gridOpacity?: number;
  /**
   * Whether edit mode hides whatever falls outside the canvas.
   *
   * Off by default: an object parked off-canvas while it is being positioned,
   * or animating in from beyond the edge, has to stay reachable. On, edit mode
   * shows exactly what the export will.
   */
  clipToCanvas?: boolean;
}

/**
 * Every setting's fallback.
 *
 * Typed `Required` so the object cannot omit one: these are what a project
 * written before a setting existed reads instead, and a missing entry would
 * surface as `undefined` at a call site expecting a colour.
 */
export const DEFAULT_PROJECT_SETTINGS: Required<ProjectSettings> = {
  defaultFPS: 30,
  defaultDuration: 10000,
  aspectRatio: "youtube_video",
  gridSnap: true,
  gridSize: 40,
  showGrid: false,
  showGhostPreview: true,
  showSnapGuides: true,
  backgroundColor: "#000000",
  workspaceColor: "#333333",
  gridColor: "#ffffff",
  gridOpacity: 0.3,
  clipToCanvas: false,
};
/**
 * Where the editor was looking when the project was saved.
 *
 * Editor state rather than document state, and saved for the same reason
 * `activeSceneId` is: reopening a project should put the user back where they
 * left off rather than at a fitted canvas at time zero with nothing selected.
 *
 * Nothing here is the container's own geometry. The fitted scale and the window
 * size are facts about one machine, so what is stored is the workspace point the
 * viewport was centred on, which reproduces the same framing at any window size.
 */
export interface ProjectView {
  /** The workspace point held at the centre of the canvas, or null to fit it. */
  center: Point | null;
  /** The user's zoom multiplier, on top of the fit-to-container scale. */
  zoom: number;
  timelineZoom: number;
  /** Playhead position in milliseconds. */
  playhead: number;
  selectedIds: string[];
  /** Whether playback restarts at the end of the scene. */
  loop: boolean;
  /** Whether timeline gestures latch onto the fixed time grid. */
  snapToGrid: boolean;
  /** Whether they latch onto clip edges, the playhead and the end of the scene. */
  snapToEdges: boolean;
  /** Whether the viewport was composing the baseline, animating, or previewing. */
  editorMode: EditorMode;
  /**
   * How each timeline row was left, keyed by the object it belongs to.
   *
   * Kept here rather than on the track, because the track list is rebuilt from
   * the animations every time they change — and rebuilt from nothing whenever
   * the scene changes, which threw a lock away for no reason the user could
   * see. By object id, not by scene, because an id is unique across the
   * document; a row means the same thing whichever scene the user is standing
   * in.
   *
   * Sparse: a row nobody has touched has no entry, so an untouched project
   * saves nothing here at all.
   */
  trackStates: Record<string, TrackViewState>;
}

/** What a user has done to one timeline row, as opposed to what is on it. */
export interface TrackViewState {
  /** Bars cannot be dragged. */
  locked?: boolean;
  /** Several animations are summarised into one row. */
  collapsed?: boolean;
}

/**
 * What a project that says nothing about the view opens as.
 *
 * A null centre means "fit the canvas", which is what every project written
 * before the view was saved should keep doing.
 */
export const DEFAULT_PROJECT_VIEW: ProjectView = {
  center: null,
  zoom: 1,
  timelineZoom: 1,
  playhead: 0,
  selectedIds: [],
  trackStates: {},
  loop: false,
  // Both snaps start on, which is where the timeline has always opened them.
  snapToGrid: true,
  snapToEdges: true,
  editorMode: 'edit',
};
