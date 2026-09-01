/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useCallback } from 'react';
import { listen, UnlistenFn } from '@tauri-apps/api/event';
import { sendToWindow } from '@/lib/platform/tauri';

export function useWindowCommunication() {
  const sendMessage = useCallback(
    async (targetWindow: string, eventName: string, payload: unknown) => {
      try {
        await sendToWindow(targetWindow, eventName, payload);
      } catch (error) {
        console.error(`Error sending to ${targetWindow}:`, error);
      }
    },
    []
  );

  const listenToEvent = useCallback(
    <T = unknown>(eventName: string, handler: (payload: T) => void): Promise<UnlistenFn> => {
      return listen<T>(eventName, (event) => {
        handler(event.payload);
      });
    },
    []
  );

  return {
    sendMessage,
    listenToEvent,
  };
}
