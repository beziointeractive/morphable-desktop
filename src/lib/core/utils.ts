/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatTime(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const milliseconds = Math.floor((ms % 1000) / 10);
  
  return `${minutes.toString().padStart(2, '0')}:${seconds
    .toString()
    .padStart(2, '0')}.${milliseconds.toString().padStart(2, '0')}`;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function lerp(start: number, end: number, t: number): number {
  return start + (end - start) * t;
}

export function debounce<Args extends unknown[]>(
  func: (...args: Args) => unknown,
  wait: number
): (...args: Args) => void {
  let timeout: ReturnType<typeof setTimeout> | null = null;

  return function executedFunction(...args: Args) {
    const later = () => {
      timeout = null;
      func(...args);
    };

    if (timeout) clearTimeout(timeout);
    timeout = setTimeout(later, wait);
  };
}

export function throttle<Args extends unknown[]>(
  func: (...args: Args) => unknown,
  limit: number
): (...args: Args) => void {
  let inThrottle: boolean;

  return function executedFunction(...args: Args) {
    if (!inThrottle) {
      func(...args);
      inThrottle = true;
      setTimeout(() => (inThrottle = false), limit);
    }
  };
}

/** File name (with extension) of a path or file:// URL, used to name spawned media objects. */
export function getFileName(urlOrPath: string): string {
  if (!urlOrPath) return '';
  let value = urlOrPath;
  try {
    value = decodeURIComponent(urlOrPath);
  } catch {
    // Malformed escapes — fall back to the raw string
  }
  return value.split(/[?#]/)[0].split(/[/\\]/).filter(Boolean).pop() || value;
}

/**
 * Display name of a project: its file name without directory or extension.
 *
 * Deliberately does not decode percent escapes the way `getFileName` does — a
 * project path is a filesystem path rather than a URL, so a literal `%` in a
 * folder name is part of the name and not the start of an escape.
 */
export function getProjectName(path: string): string {
  const fileName = path.split(/[/\\]/).filter(Boolean).pop() ?? path;
  return fileName.replace(/\.[^/.]+$/, '');
}

/** Round floating numbers for UI display without mutating runtime state precision. */
export function roundNum(val: number | undefined | null, decimals = 2): number {
  if (val === undefined || val === null || isNaN(val)) return 0;
  const factor = Math.pow(10, decimals);
  return Math.round(val * factor) / factor;
}

export function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}