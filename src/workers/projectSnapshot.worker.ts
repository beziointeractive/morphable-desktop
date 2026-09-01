/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */

export interface ProjectSnapshotRequest {
  id: number;
  type: 'serialize' | 'clone' | 'parse';
  data: any;
}

export interface ProjectSnapshotSuccessResponse {
  id: number;
  result: any;
}

export interface ProjectSnapshotErrorResponse {
  id: number;
  error: string;
}

export type ProjectSnapshotResponse =
  | ProjectSnapshotSuccessResponse
  | ProjectSnapshotErrorResponse;

self.onmessage = (e: MessageEvent<ProjectSnapshotRequest>) => {
  const { id, type, data } = e.data;
  try {
    if (type === 'serialize') {
      // Compact form, matching the JSON.stringify the main-thread save path
      // used before this op moved into the worker — the bytes written to disk
      // are the same either way, and encodeProjectFile compresses them.
      const jsonString = JSON.stringify(data);
      self.postMessage({ id, result: jsonString } as ProjectSnapshotSuccessResponse);
    } else if (type === 'clone') {
      const cloned =
        typeof structuredClone === 'function'
          ? structuredClone(data)
          : JSON.parse(JSON.stringify(data));
      self.postMessage({ id, result: cloned } as ProjectSnapshotSuccessResponse);
    } else if (type === 'parse') {
      const parsed = JSON.parse(data);
      self.postMessage({ id, result: parsed } as ProjectSnapshotSuccessResponse);
    } else {
      // An op the client asked for but this build does not know would otherwise
      // never answer, leaving the caller's promise pending until the worker
      // itself errors. Answering is cheaper than the hang.
      self.postMessage({
        id,
        error: `Unknown project snapshot op: ${String(type)}`,
      } as ProjectSnapshotErrorResponse);
    }
  } catch (error) {
    self.postMessage({
      id,
      error: error instanceof Error ? error.message : String(error),
    } as ProjectSnapshotErrorResponse);
  }
};
