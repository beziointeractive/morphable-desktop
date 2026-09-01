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

const { mockShow, mockSetFocus } = vi.hoisted(() => ({
  mockShow: vi.fn(),
  mockSetFocus: vi.fn(),
}));

vi.mock('@tauri-apps/api/webviewWindow', () => ({
  getCurrentWebviewWindow: () => ({
    show: () => mockShow(),
    setFocus: () => mockSetFocus(),
  }),
}));

import { useWindowReveal } from './useWindowReveal';

describe('useWindowReveal', () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    mockShow.mockClear();
    mockSetFocus.mockClear();
    container = document.createElement('div');
    document.body.appendChild(container);
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.removeChild(container);
  });

  function TestComponent({
    ready,
    timeoutMs,
  }: {
    ready: boolean;
    timeoutMs?: number;
  }) {
    useWindowReveal(ready, { timeoutMs });
    return null;
  }

  it('reveals window after double requestAnimationFrame when ready is true', async () => {
    const root = createRoot(container);

    await act(async () => {
      root.render(<TestComponent ready={true} timeoutMs={500} />);
    });

    expect(mockShow).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(16);
    });

    act(() => {
      vi.advanceTimersByTime(16);
    });

    expect(mockShow).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.unmount();
    });
  });

  it('reveals window on fallback timeout if ready remains false', async () => {
    const root = createRoot(container);

    await act(async () => {
      root.render(<TestComponent ready={false} timeoutMs={300} />);
    });

    expect(mockShow).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(299);
    });
    expect(mockShow).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(2);
    });
    expect(mockShow).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.unmount();
    });
  });

  it('calls appWindow.show at most once even with re-renders or StrictMode', async () => {
    const root = createRoot(container);

    await act(async () => {
      root.render(<TestComponent ready={true} timeoutMs={500} />);
    });

    act(() => {
      vi.advanceTimersByTime(35);
    });
    expect(mockShow).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.render(<TestComponent ready={true} timeoutMs={500} />);
    });

    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(mockShow).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.unmount();
    });
  });
});
