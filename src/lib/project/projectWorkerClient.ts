/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type {
  ProjectSnapshotRequest,
  ProjectSnapshotResponse,
  ProjectSnapshotSuccessResponse,
} from '../../workers/projectSnapshot.worker';

let snapshotWorkerInstance: Worker | null = null;
let snapshotReqId = 0;
const pendingSnapshotRequests = new Map<
  number,
  { resolve: (res: any) => void; reject: (err: Error) => void }
>();

function getSnapshotWorker(): Worker | null {
  if (typeof window === 'undefined' || typeof Worker === 'undefined') {
    return null;
  }
  if (!snapshotWorkerInstance) {
    try {
      snapshotWorkerInstance = new Worker(
        new URL('../../workers/projectSnapshot.worker.ts', import.meta.url),
        { type: 'module' }
      );
      snapshotWorkerInstance.onmessage = (e: MessageEvent<ProjectSnapshotResponse>) => {
        const handler = pendingSnapshotRequests.get(e.data.id);
        if (!handler) return;
        pendingSnapshotRequests.delete(e.data.id);
        if ('error' in e.data) {
          handler.reject(new Error(e.data.error));
        } else {
          const success = e.data as ProjectSnapshotSuccessResponse;
          handler.resolve(success.result);
        }
      };
      snapshotWorkerInstance.onerror = (err) => {
        const message =
          err instanceof ErrorEvent ? err.message : 'Project snapshot worker failed';
        for (const { reject } of pendingSnapshotRequests.values()) {
          reject(new Error(message));
        }
        pendingSnapshotRequests.clear();
        snapshotWorkerInstance?.terminate();
        snapshotWorkerInstance = null;
      };
    } catch {
      return null;
    }
  }
  return snapshotWorkerInstance;
}

/**
 * Serializes data to JSON string off the UI thread via Web Worker.
 */
export async function serializeJsonAsync<T>(data: T): Promise<string> {
  const worker = getSnapshotWorker();
  if (!worker) {
    return JSON.stringify(data);
  }

  const id = ++snapshotReqId;
  const payload: ProjectSnapshotRequest = {
    id,
    type: 'serialize',
    data,
  };

  return new Promise<string>((resolve, reject) => {
    pendingSnapshotRequests.set(id, { resolve, reject });
    try {
      worker.postMessage(payload);
    } catch (err) {
      pendingSnapshotRequests.delete(id);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

/**
 * Deep-clones data off the UI thread via Web Worker.
 */
export async function cloneDataAsync<T>(data: T): Promise<T> {
  const worker = getSnapshotWorker();
  if (!worker) {
    return typeof structuredClone === 'function'
      ? structuredClone(data)
      : JSON.parse(JSON.stringify(data));
  }

  const id = ++snapshotReqId;
  const payload: ProjectSnapshotRequest = {
    id,
    type: 'clone',
    data,
  };

  return new Promise<T>((resolve, reject) => {
    pendingSnapshotRequests.set(id, { resolve, reject });
    try {
      worker.postMessage(payload);
    } catch (err) {
      pendingSnapshotRequests.delete(id);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

/**
 * Parses a JSON string off the UI thread via Web Worker.
 *
 * Failures come back as plain `Error`s — the container/codec errors the caller
 * needs to tell apart from corruption are thrown on the main thread, before a
 * string is ever handed to the worker, so nothing here has to carry a type
 * across the message boundary.
 */
export async function parseJsonAsync<T = unknown>(raw: string): Promise<T> {
  const worker = getSnapshotWorker();
  if (!worker) {
    return JSON.parse(raw) as T;
  }

  const id = ++snapshotReqId;
  const payload: ProjectSnapshotRequest = {
    id,
    type: 'parse',
    data: raw,
  };

  return new Promise<T>((resolve, reject) => {
    pendingSnapshotRequests.set(id, { resolve, reject });
    try {
      worker.postMessage(payload);
    } catch (err) {
      pendingSnapshotRequests.delete(id);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}
