/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useCallback, useState } from 'react';
import { useDropzone } from 'react-dropzone';
import { open } from '@tauri-apps/plugin-dialog';
import { convertFileSrc } from '@tauri-apps/api/core';
import { grantAssetFiles } from '@/lib/platform/tauri';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Progress } from '@/components/ui/progress';
import { Badge } from '@/components/ui/badge';
import { useRuntimeStore } from '@/stores/runtimeStore';
import { useMediaUtils } from '@/hooks/useMediaUtils';
import {
  Upload,
  Image as ImageIcon,
  Video as VideoIcon,
  FileText,
  X,
  Check,
  AlertCircle,
} from 'lucide-react';
import { cn, getFileName, roundNum } from '@/lib/core/utils';
import { verifyAssetSignature, verifyDroppedSignature } from '@/lib/media/fileSignature';

interface AssetFile {
  id: string;
  file: File;
  type: 'image' | 'video' | 'audio' | 'other';
  status: 'pending' | 'loading' | 'success' | 'error';
  progress: number;
  error?: string;
  metadata?: {
    width?: number;
    height?: number;
    duration?: number;
    size: number;
  };
}

export function AssetUploader() {
  const { spawnObject } = useRuntimeStore();
  const { getMetadata, detectType } = useMediaUtils();
  const [assets, setAssets] = useState<AssetFile[]>([]);

  /** SVG arrives as `image/svg+xml`, which the signature table has no family for. */
  const isSvgFile = (file: File): boolean =>
    file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg');

  const processFile = async (file: File): Promise<AssetFile> => {
    const id = `${Date.now()}_${file.name}`;
    const type = detectType(file);
    const assetType = type.startsWith('image')
      ? 'image'
      : type.startsWith('video')
        ? 'video'
        : type.startsWith('audio')
          ? 'audio'
          : 'other';

    const asset: AssetFile = {
      id,
      file,
      type: assetType,
      status: 'loading',
      progress: 0,
      metadata: {
        size: file.size,
      },
    };

    setAssets((prev) => [...prev, asset]);

    try {
      // Checked here because a dropped file never passed through the picker,
      // which is where every other import is verified. `detectType` above reads
      // `File.type`, and the browser derives that from the extension — so a
      // `.png` that is something else arrives claiming to be an image and is
      // handed to a decoder on the strength of its name alone.
      //
      // SVG is exempt for the reason it is exempt everywhere: the signature
      // table has no vector family under the image class, and what makes an
      // imported drawing safe is `sanitizeSvg` on the toolbar's path plus the
      // `<img>` element it lands in here.
      if (assetType !== 'other' && !isSvgFile(file)) {
        const { ok, detected } = await verifyDroppedSignature(file, assetType);
        if (!ok) {
          throw new Error(
            `${file.name} is not ${assetType === 'image' ? 'an image' : `${assetType} content`}` +
            ` — its contents read as ${detected}.`
          );
        }
      }

      const metadata = await getMetadata(file);

      // A timed asset the browser could not read is not an asset. `getMetadata`
      // answers null when the decoder rejects the file — a ProRes .mov or an
      // HEVC .mp4, both of which the drop zone accepts — and the fallbacks
      // below would then land a 320x240 object with no duration and mark it a
      // success. The user is told they imported a video, gets a grey rectangle
      // that never plays, and nothing anywhere says why.
      //
      // Images are left alone: one that decodes at all carries its own size,
      // and the fallback there is a size rather than a claim that it will play.
      if (!metadata && assetType !== 'image') {
        throw new Error(`${file.name} is in a format this build cannot decode.`);
      }

      if (metadata) {
        asset.metadata = {
          size: file.size,
          width: metadata.width,
          height: metadata.height,
          duration: metadata.duration,
        };
      }

      const src = URL.createObjectURL(file);

      if (assetType === 'image') {
        spawnObject('image', {
          src,
          name: file.name,
          x: 100 + Math.random() * 200,
          y: 100 + Math.random() * 200,
          width: metadata?.width || 200,
          height: metadata?.height || 200,
          duration: metadata?.duration || 0,
        });
      } else if (assetType === 'video') {
        spawnObject('video', {
          src,
          name: file.name,
          x: 100 + Math.random() * 200,
          y: 100 + Math.random() * 200,
          width: metadata?.width || 320,
          height: metadata?.height || 240,
          autoplay: false,
          loop: true,
          duration: metadata?.duration || 0,
        });
      } else if (assetType === 'audio') {
        spawnObject('audio', {
          src,
          name: file.name,
          x: 100 + Math.random() * 200,
          y: 100 + Math.random() * 200,
          width: 48,
          height: 48,
          autoplay: false,
          loop: true,
          duration: metadata?.duration || 0,
        });
      }

      asset.status = 'success';
      asset.progress = 100;
    } catch (error) {
      asset.status = 'error';
      asset.error = error instanceof Error ? error.message : 'Failed to load asset';
    }

    setAssets((prev) => prev.map((a) => (a.id === id ? asset : a)));

    return asset;
  };

  const onDrop = useCallback(
    async (acceptedFiles: File[]) => {
      for (const file of acceptedFiles) {
        await processFile(file);
      }
    },
    [processFile]
  );

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: {
      'image/*': ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg'],
      'video/*': ['.mp4', '.webm', '.mov', '.avi'],
      // Audio was missing here and present in the other panel, so dropping a
      // track on this one did nothing at all — no object, no message, nothing
      // in the console — while the branch below that spawns an audio object
      // had been written and could never be reached.
      'audio/*': ['.mp3', '.wav', '.ogg', '.m4a', '.aac'],
    },
    multiple: true,
  });

  const handleBrowseImages = async () => {
    try {
      const selected = await open({
        multiple: true,
        filters: [
          {
            name: 'Images',
            extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'],
          },
        ],
      });

      if (selected && Array.isArray(selected)) {
        for (const path of selected) {
          const fileName = getFileName(path) || 'unknown';

          try {
            // For now, we'll use convertFileSrc for consistency and memory safety
            await processImageFromPath(path);
          } catch (error) {
            console.error(`Error processing image ${fileName}:`, error);
          }
        }
      }
    } catch (error) {
      console.error('Error browsing images:', error);
    }
  };

  const processImageFromPath = async (path: string) => {
    const fileName = getFileName(path) || 'unknown';
    const id = `${Date.now()}_${fileName}`;

    const ext = fileName.split('.').pop()?.toLowerCase() || '';

    // The extension is a hint with no authority. Confirm the content is what it
    // claims to be before it reaches a decoder.
    //
    // SVG is skipped because the signature table has no vector family under the
    // image class, so asking would refuse every one of them. It is *not*
    // sanitised on this path — `sanitizeSvg` runs only on the toolbar's own SVG
    // import. What makes it safe here is where it lands: an `<img>` element,
    // inside which SVG script does not execute. Anyone adding a third import
    // route should copy that reasoning rather than the exemption.
    if (ext !== 'svg') {
      const { ok, detected } = await verifyAssetSignature(path, 'image');
      if (!ok) {
        console.error(`[Assets] Refused ${fileName}: content signature is "${detected}", not an image`);
        return;
      }
    }
    const mimeTypes: Record<string, string> = {
      'png': 'image/png',
      'jpg': 'image/jpeg',
      'jpeg': 'image/jpeg',
      'gif': 'image/gif',
      'webp': 'image/webp',
      'svg': 'image/svg+xml',
    };
    const mimeType = mimeTypes[ext] || 'image/png';

    // Create a dummy File object for tracking
    const dummyFile = new File([], fileName, { type: mimeType });

    const asset: AssetFile = {
      id,
      file: dummyFile,
      type: 'image',
      status: 'loading',
      progress: 0,
      metadata: {
        size: 0,
      },
    };

    setAssets((prev) => [...prev, asset]);

    try {
      // The asset protocol only serves paths it has been explicitly granted;
      // a file picked here has never been through that.
      await grantAssetFiles([path]);
      // Use convertFileSrc to create a file URL without loading into memory
      const src = convertFileSrc(path);

      let width = 200;
      let height = 200;

      try {
        const img = new Image();
        img.src = src;

        await new Promise<void>((resolve, reject) => {
          const timeout = setTimeout(() => {
            reject(new Error('Timeout loading image'));
          }, 5000);

          img.onload = () => {
            clearTimeout(timeout);
            width = img.naturalWidth || 200;
            height = img.naturalHeight || 200;
            resolve();
          };

          img.onerror = (e) => {
            clearTimeout(timeout);
            console.warn('Image load error:', e);
            reject(new Error('Failed to load image'));
          };
        });

        asset.metadata = {
          size: 0,
          width,
          height,
        };
      } catch (metadataError) {
        console.warn('Could not load image dimensions, using defaults:', metadataError);
        asset.metadata = {
          size: 0,
          width,
          height,
        };
      }

      spawnObject('image', {
        src,
        name: fileName,
        x: 100 + Math.random() * 200,
        y: 100 + Math.random() * 200,
        width,
        height,
        duration: 0,
      });

      asset.status = 'success';
      asset.progress = 100;
    } catch (error) {
      asset.status = 'error';
      asset.error = error instanceof Error ? error.message : 'Failed to load image';
    }

    setAssets((prev) => prev.map((a) => (a.id === id ? asset : a)));
  };

  const handleBrowseVideos = async () => {
    try {
      const selected = await open({
        multiple: true,
        filters: [
          {
            name: 'Videos',
            extensions: ['mp4', 'webm', 'mov', 'avi'],
          },
        ],
      });

      if (selected && Array.isArray(selected)) {
        for (const path of selected) {
          await processVideoFromPath(path);
        }
      }
    } catch (error) {
      console.error('Error browsing videos:', error);
    }
  };

  const processVideoFromPath = async (path: string) => {
    const fileName = getFileName(path) || 'unknown';
    const id = `${Date.now()}_${fileName}`;

    // Confirm the content is a video container before handing it to the
    // platform demuxer. The header probe is bounded natively, so this costs the
    // same on a two-hour film as on a five-second clip.
    const signature = await verifyAssetSignature(path, 'video');
    if (!signature.ok) {
      console.error(`[Assets] Refused ${fileName}: content signature is "${signature.detected}", not a video`);
      return;
    }

    const ext = fileName.split('.').pop()?.toLowerCase() || '';
    const mimeTypes: Record<string, string> = {
      'mp4': 'video/mp4',
      'webm': 'video/webm',
      'mov': 'video/quicktime',
      'avi': 'video/x-msvideo',
    };
    const mimeType = mimeTypes[ext] || 'video/mp4';

    // Create a dummy File object for tracking
    const dummyFile = new File([], fileName, { type: mimeType });

    const asset: AssetFile = {
      id,
      file: dummyFile,
      type: 'video',
      status: 'loading',
      progress: 0,
      metadata: {
        size: 0,
      },
    };

    setAssets((prev) => [...prev, asset]);

    try {
      await grantAssetFiles([path]);
      // Use convertFileSrc to create a file URL without loading into memory
      const src = convertFileSrc(path);
      console.log('Created convertFileSrc URL for video:', src);

      let width = 320;
      let height = 240;
      let duration = 0;

      try {
        const video = document.createElement('video');
        video.preload = 'metadata';
        video.src = src;

        await new Promise<void>((resolve) => {
          const timeout = setTimeout(() => {
            console.warn('Timeout loading video metadata, using defaults');
            resolve();
          }, 10000); // 10 second timeout for large files

          video.onloadedmetadata = () => {
            clearTimeout(timeout);
            width = video.videoWidth || 320;
            height = video.videoHeight || 240;
            duration = video.duration || 0;
            console.log('Video metadata loaded:', { width, height, duration });
            resolve();
          };

          video.onerror = (e) => {
            clearTimeout(timeout);
            console.error('Video metadata load error:', e);
            resolve(); // Continue with defaults
          };

          video.load();
        });
      } catch (metadataError) {
        console.warn('Could not load video metadata:', metadataError);
      }

      asset.metadata = {
        size: 0, // Size not available without reading file
        width,
        height,
        duration,
      };

      spawnObject('video', {
        src,
        name: fileName,
        x: 100 + Math.random() * 200,
        y: 100 + Math.random() * 200,
        width,
        height,
        autoplay: false,
        loop: true,
        duration,
      });

      asset.status = 'success';
      asset.progress = 100;
    } catch (error) {
      asset.status = 'error';
      asset.error = error instanceof Error ? error.message : 'Failed to load video';
    }

    setAssets((prev) => prev.map((a) => (a.id === id ? asset : a)));
  };

  const removeAsset = (id: string) => {
    setAssets((prev) => prev.filter((a) => a.id !== id));
  };

  const clearAll = () => {
    setAssets([]);
  };

  const formatFileSize = (bytes: number): string => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  const getStatusIcon = (status: AssetFile['status']) => {
    switch (status) {
      case 'loading':
        return <div className="h-4 w-4 animate-spin rounded-full border-2 border-primary border-t-transparent" />;
      case 'success':
        return <Check className="h-4 w-4 text-green-500" />;
      case 'error':
        return <AlertCircle className="h-4 w-4 text-destructive" />;
      default:
        return null;
    }
  };

  return (
    <Card className="h-full flex flex-col">
      <CardHeader>
        <CardTitle className="text-sm">Assets</CardTitle>
        <CardDescription className="text-xs">
          Upload images and videos to your project
        </CardDescription>
      </CardHeader>
      <CardContent className="flex-1 flex flex-col gap-4 p-4">
        <div
          {...getRootProps()}
          className={cn(
            'flex flex-col items-center justify-center gap-3 rounded-lg border-2 border-dashed p-6 transition-colors cursor-pointer',
            isDragActive
              ? 'border-primary bg-primary/5'
              : 'border-muted-foreground/25 hover:border-primary/50 hover:bg-accent/50'
          )}
        >
          <input {...getInputProps()} />
          <Upload className="h-10 w-10 text-muted-foreground" />
          <div className="text-center">
            <p className="text-sm font-medium">
              {isDragActive ? 'Drop files here' : 'Drag & drop files here'}
            </p>
            <p className="text-xs text-muted-foreground mt-1">
              or click to browse
            </p>
          </div>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={(e) => {
                e.stopPropagation();
                handleBrowseImages();
              }}
            >
              <ImageIcon className="h-4 w-4 mr-2" />
              Images
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={(e) => {
                e.stopPropagation();
                handleBrowseVideos();
              }}
            >
              <VideoIcon className="h-4 w-4 mr-2" />
              Videos
            </Button>
          </div>
        </div>

        {assets.length > 0 && (
          <>
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-medium">
                Uploaded ({assets.length})
              </h4>
              <Button variant="ghost" size="sm" onClick={clearAll}>
                Clear All
              </Button>
            </div>

            <ScrollArea className="flex-1 -mx-4 px-4">
              <div className="space-y-2">
                {assets.map((asset) => (
                  <Card key={asset.id} className="overflow-hidden">
                    <CardContent className="p-3">
                      <div className="flex items-start gap-3">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-muted">
                          {asset.type === 'image' && (
                            <ImageIcon className="h-5 w-5 text-muted-foreground" />
                          )}
                          {asset.type === 'video' && (
                            <VideoIcon className="h-5 w-5 text-muted-foreground" />
                          )}
                          {asset.type === 'other' && (
                            <FileText className="h-5 w-5 text-muted-foreground" />
                          )}
                        </div>

                        <div className="flex-1 min-w-0 space-y-1">
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-sm font-medium truncate">
                              {asset.file.name}
                            </p>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-6 w-6 shrink-0"
                              onClick={() => removeAsset(asset.id)}
                            >
                              <X className="h-3 w-3" />
                            </Button>
                          </div>

                          <div className="flex items-center gap-2 text-xs text-muted-foreground">
                            <Badge variant="outline" className="h-5">
                              {asset.type}
                            </Badge>
                            <span>{formatFileSize(asset.metadata?.size || 0)}</span>
                            {asset.metadata?.width && asset.metadata?.height && (
                              <span>
                                {roundNum(asset.metadata.width, 2)} × {roundNum(asset.metadata.height, 2)}
                              </span>
                            )}
                            {asset.metadata?.duration && (
                              <span>{asset.metadata.duration.toFixed(1)}s</span>
                            )}
                          </div>

                          {asset.status === 'loading' && (
                            <Progress value={asset.progress} className="h-1" />
                          )}

                          {asset.status === 'error' && asset.error && (
                            <p className="text-xs text-destructive">{asset.error}</p>
                          )}
                        </div>

                        <div className="shrink-0">{getStatusIcon(asset.status)}</div>
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            </ScrollArea>
          </>
        )}
      </CardContent>
    </Card>
  );
}