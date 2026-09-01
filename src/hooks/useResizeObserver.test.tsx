// @vitest-environment jsdom
/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { useResizeObserver } from './useResizeObserver';

describe('useResizeObserver', () => {
  let callbacks: ((entries: ResizeObserverEntry[]) => void)[] = [];
  let disconnectMock = vi.fn();
  let observeMock = vi.fn();
  let container: HTMLDivElement;

  beforeEach(() => {
    callbacks = [];
    disconnectMock = vi.fn();
    observeMock = vi.fn();
    container = document.createElement('div');
    document.body.appendChild(container);

    vi.stubGlobal(
      'ResizeObserver',
      class MockResizeObserver {
        constructor(cb: (entries: ResizeObserverEntry[]) => void) {
          callbacks.push(cb);
        }
        observe = observeMock;
        disconnect = disconnectMock;
        unobserve = vi.fn();
      }
    );
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    document.body.removeChild(container);
  });

  function TestComponent({
    target,
    onResize,
    quantize,
  }: {
    target: HTMLElement;
    onResize: (entry: ResizeObserverEntry) => void;
    quantize?: boolean;
  }) {
    useResizeObserver(target, onResize, { quantize });
    return null;
  }

  it('coalesces multiple resize notifications in one frame to a single callback', async () => {
    const el = document.createElement('div');
    const onResize = vi.fn();
    const root = createRoot(container);

    await act(async () => {
      root.render(<TestComponent target={el} onResize={onResize} />);
    });

    expect(observeMock).toHaveBeenCalledWith(el);
    expect(callbacks.length).toBe(1);

    const trigger = callbacks[0];

    trigger([
      { contentRect: { width: 100, height: 200 } } as unknown as ResizeObserverEntry,
    ]);
    trigger([
      { contentRect: { width: 105, height: 200 } } as unknown as ResizeObserverEntry,
    ]);
    trigger([
      { contentRect: { width: 110, height: 200 } } as unknown as ResizeObserverEntry,
    ]);

    expect(onResize).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(16);
    });

    expect(onResize).toHaveBeenCalledTimes(1);
    expect(onResize).toHaveBeenCalledWith(
      expect.objectContaining({
        contentRect: { width: 110, height: 200 },
      })
    );

    await act(async () => {
      root.unmount();
    });
  });

  it('bails when subpixel-only changes occur and quantize is enabled', async () => {
    const el = document.createElement('div');
    const onResize = vi.fn();
    const root = createRoot(container);

    await act(async () => {
      root.render(<TestComponent target={el} onResize={onResize} quantize={true} />);
    });

    const trigger = callbacks[0];

    trigger([
      { contentRect: { width: 100.2, height: 200.1 } } as unknown as ResizeObserverEntry,
    ]);
    act(() => {
      vi.advanceTimersByTime(16);
    });
    expect(onResize).toHaveBeenCalledTimes(1);

    trigger([
      { contentRect: { width: 100.4, height: 200.3 } } as unknown as ResizeObserverEntry,
    ]);
    act(() => {
      vi.advanceTimersByTime(16);
    });

    expect(onResize).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.unmount();
    });
  });

  it('disconnects and cancels pending animation frame on unmount', async () => {
    const el = document.createElement('div');
    const onResize = vi.fn();
    const root = createRoot(container);

    await act(async () => {
      root.render(<TestComponent target={el} onResize={onResize} />);
    });

    const trigger = callbacks[0];
    trigger([
      { contentRect: { width: 100, height: 200 } } as unknown as ResizeObserverEntry,
    ]);

    await act(async () => {
      root.unmount();
    });

    expect(disconnectMock).toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(16);
    });

    expect(onResize).not.toHaveBeenCalled();
  });
});
