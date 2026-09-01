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
import { withDeadline } from '@/lib/core/deadline';

/**
 * How long a media element is given to say whether it can be read.
 *
 * Every promise below was built on an element's `load` and `error` events
 * alone. Most files fire one of the two — but a truncated container or a
 * codec the platform half-recognises can fire neither, and the promise then
 * never settles and the caller awaiting it never returns. Generous, because
 * a large local file on a slow disk is a legitimate slow answer.
 */
const MEDIA_DEADLINE_MS = 30_000;

// audioTracks is a non-standard media API, so lib.dom does not type it
declare global {
  interface HTMLVideoElement {
    audioTracks?: { length: number };
  }
}

export interface MediaMetadata {
  duration: number;
  width?: number;
  height?: number;
  type: string;
  size: number;
  format?: string;
  codec?: string;
  fps?: number;
  aspectRatio?: number;
  bitrate?: number;
  hasAudio?: boolean;
}

export interface AudioMetadata {
  duration: number;
  sampleRate?: number;
  channels?: number;
  bitrate?: number;
  format?: string;
}

export function useMediaUtils() {

  const detectType = useCallback((file: File): string => {
    return file.type || 'application/octet-stream';
  }, []);

  const getImageMetadata = useCallback(
    async (file: File): Promise<MediaMetadata | null> => {

      try {
        return await withDeadline(new Promise((resolve, reject) => {
          const img = new Image();

          img.onload = () => {
            const metadata: MediaMetadata = {
              width: img.naturalWidth,
              height: img.naturalHeight,
              duration: 0,
              type: file.type,
              size: file.size,
              aspectRatio: img.naturalWidth / img.naturalHeight,
            };

            URL.revokeObjectURL(img.src);
            resolve(metadata);
          };

          img.onerror = () => {
            URL.revokeObjectURL(img.src);
            reject(new Error('Failed to load image'));
          };

          img.src = URL.createObjectURL(file);
        }), MEDIA_DEADLINE_MS, 'reading the image metadata');
      } catch (err) {
        console.warn('[useMediaUtils] Failed to extract image metadata:', err);
        return null;
      }
    },
    []
  );

  const getVideoMetadata = useCallback(
    async (file: File): Promise<MediaMetadata | null> => {

      try {
        return await withDeadline(new Promise((resolve, reject) => {
          const video = document.createElement('video');
          video.preload = 'metadata';

          video.onloadedmetadata = () => {
            const metadata: MediaMetadata = {
              width: video.videoWidth,
              height: video.videoHeight,
              duration: video.duration,
              type: file.type,
              size: file.size,
              aspectRatio: video.videoWidth / video.videoHeight,
              hasAudio: false,
            };

            if ('audioTracks' in video && video.audioTracks) {
              metadata.hasAudio = video.audioTracks.length > 0;
            }

            URL.revokeObjectURL(video.src);
            video.remove();
            resolve(metadata);
          };

          video.onerror = () => {
            URL.revokeObjectURL(video.src);
            video.remove();
            reject(new Error('Failed to load video'));
          };

          video.src = URL.createObjectURL(file);
        }), MEDIA_DEADLINE_MS, 'reading the video metadata');
      } catch (err) {
        console.warn('[useMediaUtils] Failed to extract video metadata:', err);
        return null;
      }
    },
    []
  );

  const getAudioMetadata = useCallback(
    async (file: File): Promise<AudioMetadata | null> => {

      try {
        return await withDeadline(new Promise((resolve, reject) => {
          const audio = new Audio();

          audio.onloadedmetadata = () => {
            const metadata: AudioMetadata = {
              duration: audio.duration,
              format: file.type,
            };

            URL.revokeObjectURL(audio.src);
            audio.remove();
            resolve(metadata);
          };

          audio.onerror = () => {
            URL.revokeObjectURL(audio.src);
            audio.remove();
            reject(new Error('Failed to load audio'));
          };

          audio.src = URL.createObjectURL(file);
        }), MEDIA_DEADLINE_MS, 'reading the audio metadata');
      } catch (err) {
        console.warn('[useMediaUtils] Failed to extract audio metadata:', err);
        return null;
      }
    },
    []
  );

  /**
   * Auto-detect media type and extract appropriate metadata
   */
  const getMetadata = useCallback(
    async (file: File): Promise<MediaMetadata | null> => {
      // The class from the browser's own MIME type. This used to accept a path
      // as well and sniff the extension, which was a fourth accept-list
      // disagreeing with the three the codebase already had — and no caller
      // ever passed one.
      const type = file.type.split('/')[0];

      if (type === 'image') {
        return await getImageMetadata(file);
      } else if (type === 'video') {
        return await getVideoMetadata(file);
      } else if (type === 'audio') {
        const audioMeta = await getAudioMetadata(file);
        if (audioMeta) {
          return {
            duration: audioMeta.duration,
            type: file.type,
            size: file.size,
            format: audioMeta.format,
            bitrate: audioMeta.bitrate,
          };
        }
        return null;
      } else {
        return null;
      }
    },
    [getImageMetadata, getVideoMetadata, getAudioMetadata]
  );

  /**
   * Load image as ImageData (for canvas manipulation)
   */
  const loadImageData = useCallback(
    async (src: string): Promise<ImageData | null> => {

      try {
        return await withDeadline(new Promise((resolve, reject) => {
          const img = new Image();
          img.crossOrigin = 'anonymous';

          img.onload = () => {
            try {
              const canvas = document.createElement('canvas');
              canvas.width = img.naturalWidth;
              canvas.height = img.naturalHeight;

              const ctx = canvas.getContext('2d');
              if (!ctx) {
                reject(new Error('Failed to get canvas context'));
                return;
              }

              ctx.drawImage(img, 0, 0);
              const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);

              URL.revokeObjectURL(img.src);
              canvas.remove();
              resolve(imageData);
            } catch (err) {
              reject(err);
            }
          };

          img.onerror = () => {
            URL.revokeObjectURL(img.src);
            reject(new Error('Failed to load image'));
          };

          img.src = src;
        }), MEDIA_DEADLINE_MS, 'loading the image data');
      } catch (err) {
        console.warn('[useMediaUtils] Failed to load image data:', err);
        return null;
      }
    },
    []
  );

  return {
    detectType,
    getMetadata,
    getImageMetadata,
    getVideoMetadata,
    getAudioMetadata,
    loadImageData,
  };
}