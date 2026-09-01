/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { svgToShapeObjects, SvgConversionError, type SvgToShapeOptions, type ShapeObjectDraft } from '../lib/svg/svgToShape';

export interface SvgImportWorkerRequest {
  id: number;
  markup: string;
  options?: SvgToShapeOptions;
}

export interface SvgImportWorkerSuccessResponse {
  id: number;
  drafts: ShapeObjectDraft[];
}

export interface SvgImportWorkerErrorResponse {
  id: number;
  error: string;
  /**
   * Error classes do not survive postMessage, so the kind travels as data.
   * A conversion refusal (bad markup, budget, depth) must be distinguishable
   * from an unexpected crash — the caller maps the first to its
   * "could not be parsed" message and lets the second surface as-is.
   */
  errorKind: 'svg-conversion' | 'unexpected';
}

export type SvgImportWorkerResponse = SvgImportWorkerSuccessResponse | SvgImportWorkerErrorResponse;

self.onmessage = (e: MessageEvent<SvgImportWorkerRequest>) => {
  const { id, markup, options } = e.data;
  try {
    const drafts = svgToShapeObjects(markup, options);
    self.postMessage({ id, drafts } as SvgImportWorkerSuccessResponse);
  } catch (error) {
    self.postMessage({
      id,
      error: error instanceof Error ? error.message : String(error),
      errorKind: error instanceof SvgConversionError ? 'svg-conversion' : 'unexpected',
    } as SvgImportWorkerErrorResponse);
  }
};
