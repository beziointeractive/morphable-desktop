/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { describe, it, expect } from 'vitest';
import { serializeJsonAsync, cloneDataAsync, parseJsonAsync } from './projectWorkerClient';

describe('projectWorkerClient', () => {
  it('serializes objects to JSON asynchronously', async () => {
    const data = { id: 1, name: 'Project 1', items: [1, 2, 3] };
    const json = await serializeJsonAsync(data);
    expect(JSON.parse(json)).toEqual(data);
  });

  it('serializes to compact JSON without indentation', async () => {
    const data = { id: 1, name: 'Project 1' };
    const json = await serializeJsonAsync(data);
    expect(json).toBe('{"id":1,"name":"Project 1"}');
  });

  it('deep clones objects preserving nested data', async () => {
    const data = { root: { scene: { width: 1920, height: 1080 } } };
    const copy = await cloneDataAsync(data);
    expect(copy).toEqual(data);
    expect(copy).not.toBe(data);
    expect(copy.root).not.toBe(data.root);
  });

  it('parses JSON strings asynchronously', async () => {
    const raw = '{"scene":{"objects":[{"id":"a"}]},"settings":{}}';
    const parsed = await parseJsonAsync<unknown>(raw);
    expect(parsed).toEqual({ scene: { objects: [{ id: 'a' }] }, settings: {} });
  });

  it('rejects for JSON that cannot be parsed', async () => {
    // Corruption reaches the caller as a generic parse failure — the typed
    // ProjectContainerError is raised on the main thread before the worker is
    // involved, so the parse path only ever reports damage.
    await expect(parseJsonAsync('{"scene":')).rejects.toBeInstanceOf(Error);
    await expect(parseJsonAsync('not json at all')).rejects.toBeInstanceOf(Error);
  });

  it('round-trips through serialize and parse', async () => {
    const data = { root: { scene: { keyframes: [1, 2, 3] } } };
    const parsed = await parseJsonAsync(await serializeJsonAsync(data));
    expect(parsed).toEqual(data);
  });
});
