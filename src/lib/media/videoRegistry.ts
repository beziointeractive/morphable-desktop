/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
/**
 * Registry of the <video> elements backing video scene objects.
 *
 * These elements are created with `document.createElement('video')` and used
 * directly as Konva image sources — they are never appended to the document,
 * so `document.querySelectorAll('video')` cannot see them. The exporter needs
 * a handle on them to seek each frame, hence this registry.
 */
export interface RegisteredVideo {
  objectId: string;
  element: HTMLVideoElement;
  /** Maps a timeline position (ms) to the source time (s) this clip should show. */
  getSourceTime: (timelineMs: number) => number;
}

const videos = new Map<string, RegisteredVideo>();

/** Registers a video element; returns an unregister function. */
export function registerVideo(entry: RegisteredVideo): () => void {
  videos.set(entry.objectId, entry);
  return () => {
    // Only clear if this exact entry is still the registered one, so a
    // re-registration from a newer element isn't undone by an older cleanup.
    if (videos.get(entry.objectId) === entry) {
      videos.delete(entry.objectId);
    }
  };
}

export function getRegisteredVideos(): RegisteredVideo[] {
  return Array.from(videos.values());
}
