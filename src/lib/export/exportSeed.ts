/**
 * What the export window is showing, of the parts the scene owns.
 *
 * The window is seeded once — when it opens, in answer to its own request — and
 * carries no canvas-size control, so these are the fields it cannot correct for
 * itself.
 */
export interface ExportSeed {
  aspectRatio: string;
  width: number;
  height: number;
}

/**
 * Whether a seeded export window has been left describing a scene that changed.
 *
 * Switching scene, or resizing the canvas in project settings, moves the
 * geometry out from under a window that opened on the old one. The render then
 * clips the layer to the seeded size while the scene draws itself at the new
 * one: a 1080x1920 scene exported as 1920x1080 writes successfully, with the
 * backdrop 840px short of the right edge and the bottom 840px of the artwork
 * absent. Nothing reports it, because nothing failed.
 *
 * Geometry only. Duration and frame rate are deliberately not compared: the
 * window owns the trim (`startFrame`/`endFrame`) and the frame rate once it is
 * open, and re-seeding on those would discard a range the user set by hand to
 * correct a drift that costs them nothing. A stale aspect ratio also invalidates
 * the resolution list the window is offering, which is why that one cannot be
 * left alone.
 */
export function exportSeedIsStale(seeded: ExportSeed | null, live: ExportSeed): boolean {
  if (!seeded) return false;
  return seeded.aspectRatio !== live.aspectRatio
    || seeded.width !== live.width
    || seeded.height !== live.height;
}
