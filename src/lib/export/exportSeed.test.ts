import { describe, expect, it } from 'vitest';
import { exportSeedIsStale, type ExportSeed } from './exportSeed';

const seed = (over: Partial<ExportSeed> = {}): ExportSeed => ({
  aspectRatio: 'youtube_video',
  width: 1920,
  height: 1080,
  ...over,
});

describe('exportSeedIsStale', () => {
  it('is not stale when nothing has been seeded yet', () => {
    // No window has asked, so there is nothing out of date to correct.
    expect(exportSeedIsStale(null, seed())).toBe(false);
  });

  it('is not stale while the scene still has the geometry the window opened on', () => {
    expect(exportSeedIsStale(seed(), seed())).toBe(false);
  });

  it('is stale when the canvas name changed', () => {
    expect(exportSeedIsStale(seed(), seed({ aspectRatio: 'tiktok_video', width: 1080, height: 1920 }))).toBe(true);
  });

  it('is stale when the dimensions changed under an unchanged name', () => {
    // A build that redefines a preset moves the numbers without moving the name.
    expect(exportSeedIsStale(seed(), seed({ width: 3840, height: 2160 }))).toBe(true);
  });

  it('ignores everything the window owns once it is open', () => {
    // Comparing duration or frame rate here would throw away a hand-set trim.
    const live = { ...seed(), fps: 60, totalDuration: 99_000 } as ExportSeed;
    expect(exportSeedIsStale(seed(), live)).toBe(false);
  });
});
