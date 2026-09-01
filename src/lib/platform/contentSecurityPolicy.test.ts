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
import { readFileSync } from 'fs';
import path from 'path';

/**
 * The Content Security Policy the application ships, checked against what the
 * host actually asks the webview to load.
 *
 * There is no module under test here. The policy is configuration — one string
 * in `tauri.conf.json`, from which `vite.config.ts` derives the development
 * variant — and it is checked here because it is the kind of configuration
 * whose failures are silent. A refused image is indistinguishable from a
 * missing file on the canvas: the object renders as a placeholder and the
 * missing-asset dialog names it, so a policy that blocks the asset protocol
 * looks exactly like a project whose media has been deleted. That is how a
 * broken policy survived the Tauri v2 migration.
 *
 * Both sources below are things v2 moved, and both were wrong afterwards:
 *
 *   - `convertFileSrc` returns `http://asset.localhost/...` on Windows unless
 *     `useHttpsScheme` is set, where v1 returned `https://`. A policy naming
 *     only the `https` form refuses every image, video and audio file.
 *   - IPC is a `fetch` to `http://ipc.localhost` where v1 used `postMessage`.
 *     A `connect-src` omitting it blocks every command; Tauri then falls back
 *     to `postMessage`, so the application still runs and the breakage shows
 *     up only as console noise.
 *
 * Asserting both schemes rather than just the one this platform uses, because
 * the choice is a config flag away and a policy that only works on the
 * developer's own machine is the failure being guarded against.
 */

/** The policy a packaged build enforces, read from the file that defines it. */
function productionPolicy(): string {
  const configPath = path.resolve(__dirname, '../../../src-tauri/tauri.conf.json');
  return JSON.parse(readFileSync(configPath, 'utf-8')).app.security.csp;
}

/** The sources listed for one directive, or none when it is absent. */
function sourcesFor(policy: string, directive: string): string[] {
  const found = policy
    .split(';')
    .map(entry => entry.trim())
    .find(entry => entry === directive || entry.startsWith(`${directive} `));
  return found ? found.split(/\s+/).slice(1) : [];
}

describe('the shipped Content Security Policy', () => {
  it('serves media over both asset protocol schemes', () => {
    // `media-src` as well as `img-src`: video and audio are refused by a
    // different directive than images, and fail just as quietly.
    for (const directive of ['img-src', 'media-src']) {
      const sources = sourcesFor(productionPolicy(), directive);
      expect(sources, `${directive} must allow the Windows asset scheme`)
        .toContain('http://asset.localhost');
      expect(sources, `${directive} must allow the https asset scheme`)
        .toContain('https://asset.localhost');
    }
  });

  it('allows the IPC endpoint Tauri v2 fetches', () => {
    const connect = sourcesFor(productionPolicy(), 'connect-src');
    expect(connect).toContain('ipc:');
    expect(connect).toContain('http://ipc.localhost');
  });

  it('still refuses what the policy exists to refuse', () => {
    // The sources above are widened by hand, and widening the wrong directive
    // is the way this file stops meaning anything. Remote script and framing
    // are what the policy is for.
    const production = productionPolicy();
    expect(sourcesFor(production, 'script-src')).toEqual(["'self'"]);
    expect(sourcesFor(production, 'object-src')).toEqual(["'none'"]);
    expect(sourcesFor(production, 'frame-src')).toEqual(["'none'"]);
    expect(sourcesFor(production, 'base-uri')).toEqual(["'none'"]);
  });

  it('lists no source twice', () => {
    // A duplicate is harmless to the browser and a sign the string was edited
    // by hand in two places, which is the habit this policy was rescued from.
    for (const entry of productionPolicy().split(';')) {
      const [name, ...sources] = entry.trim().split(/\s+/);
      if (!name) continue;
      expect(new Set(sources).size, `${name} repeats a source`).toBe(sources.length);
    }
  });
});
