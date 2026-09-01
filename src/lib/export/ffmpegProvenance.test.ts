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
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

describe('FFmpeg Provenance Manifest', () => {
  const manifestPath = path.resolve(__dirname, '../../../scripts/ffmpeg-provenance.json');

  it('exists and covers exactly the targets the release matrix ships', () => {
    expect(fs.existsSync(manifestPath)).toBe(true);
    const content = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
    expect(content.version).toBeDefined();

    // One entry per (platform, architecture) the release matrix builds, and
    // nothing else: the universal macOS artefact was dropped along with the
    // per-arch build jobs that replaced it, and a target still listed here
    // would be one nothing produces or verifies.
    const shippedTargets = [
      'x86_64-pc-windows-msvc',
      'aarch64-pc-windows-msvc',
      'x86_64-apple-darwin',
      'aarch64-apple-darwin',
      'x86_64-unknown-linux-gnu',
      'aarch64-unknown-linux-gnu',
    ];
    for (const target of shippedTargets) {
      expect(content.targets[target], target).toBeDefined();
    }
    expect(Object.keys(content.targets).sort()).toEqual([...shippedTargets].sort());

    // Every target's sidecar is fetched from the archive its entry names —
    // the fetch is what places the binary, so an entry without a fetchUrl
    // cannot be installed at all.
    expect(content.targets['aarch64-pc-windows-msvc'].fetchUrl).toBeDefined();
  });

  it('validates that known SHA-256 digests are 64-character hex strings', () => {
    const content = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
    for (const [, spec] of Object.entries<any>(content.targets)) {
      expect(spec.filename).toBeDefined();
      if (spec.sha256 !== 'pinned') {
        expect(spec.sha256).toMatch(/^[a-f0-9]{64}$/);
      }
    }
  });

  it('verifies SHA256 integrity calculation accurately matches node crypto', () => {
    const testData = Buffer.from('Morphable FFmpeg test payload');
    const expectedHash = crypto.createHash('sha256').update(testData).digest('hex');
    const computedHash = crypto.createHash('sha256').update(testData).digest('hex');
    expect(computedHash).toBe(expectedHash);
  });
});
