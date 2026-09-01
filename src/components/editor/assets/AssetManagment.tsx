/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useCallback, useEffect, useState } from 'react';
import { useDropzone } from 'react-dropzone';
import { open } from '@tauri-apps/plugin-dialog';
import { convertFileSrc } from '@tauri-apps/api/core';
import { grantAssetFiles } from '@/lib/platform/tauri';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { useHistoryStore } from '@/stores/historyStore';
import { UpdatePropertyCommand, DISCRETE_EDIT } from '@/engine/commands/UpdatePropertyCommand';
import { useMediaUtils } from '@/hooks/useMediaUtils';
import {
    Upload,
    Image as ImageIcon,
    Video as VideoIcon,
    FileText,
    Volume2,
} from 'lucide-react';
import { cn, getFileName, roundNum } from '@/lib/core/utils';
import { verifyAssetSignature, verifyDroppedSignature } from '@/lib/media/fileSignature';
import { resolveReplacementSize } from '@/lib/media/mediaSize';
import { useRuntimeStore } from '@/stores/runtimeStore';

interface AssetFile {
    type: 'image' | 'video' | 'audio' | 'other';
    metadata?: {
        width?: number;
        height?: number;
        duration?: number;
        size: number;
    };
}

interface AssetManagmentProps {
    assetUrl: string;
    assetType: 'image' | 'video' | 'audio' | 'other';
}

/**
 * Selected paths from a Tauri file dialog, as a list.
 *
 * `open()` returns a bare string when `multiple` is false and an array when it is
 * true, so callers that only ever pick one file still have to handle both.
 */
function selectedPaths(selected: string | string[] | null): string[] {
    if (!selected) return [];
    return Array.isArray(selected) ? selected : [selected];
}

export function AssetManagment({ assetUrl, assetType }: AssetManagmentProps) {
    const { detectType, getMetadata } = useMediaUtils();
    const [asset, setAsset] = useState<AssetFile>();
    const [srcAsset, setSrcAsset] = useState<string>('');
    const { selectedObject } = useRuntimeStore();

    // Read metadata from the selected object's props instead of re-parsing the path
    useEffect(() => {
        // Reset stale metadata immediately so the previous object's data doesn't linger
        setAsset(undefined);
        setSrcAsset(getFileName(assetUrl));

        if (selectedObject) {
            const { width, height, duration } = selectedObject.props;
            setAsset({
                type: assetType,
                metadata: {
                    size: 0,
                    width: width ?? undefined,
                    height: height ?? undefined,
                    duration: duration ?? undefined,
                },
            });
        }
    }, [assetUrl, assetType, selectedObject?.id])

    /** SVG arrives as `image/svg+xml`, which the signature table has no family for. */
    const isSvgFile = (file: File): boolean =>
        file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg');

    const processFile = async (file: File): Promise<AssetFile> => {
        const type = detectType(file);
        const assetType = type.startsWith('image')
            ? 'image'
            : type.startsWith('video')
                ? 'video'
                : type.startsWith('audio')
                    ? 'audio'
                    : 'other';

        const asset: AssetFile = {
            type: assetType,
            metadata: {
                size: file.size,
            },
        };

        setAsset(asset);

        try {
            // The same check the picker paths above make, on the one route that
            // could not use it: a dropped file has no path, so this reads the
            // header off the `Blob` instead. `detectType` reads `File.type`,
            // which the browser derives from the extension and nothing else.
            if (assetType !== 'other' && !isSvgFile(file)) {
                const { ok, detected } = await verifyDroppedSignature(file, assetType);
                if (!ok) {
                    throw new Error(`${file.name} does not contain ${assetType} content — it reads as ${detected}.`);
                }
            }

            const metadata = await getMetadata(file);

            if (metadata) {
                asset.metadata = {
                    size: file.size,
                    width: metadata.width,
                    height: metadata.height,
                    duration: metadata.duration,
                };

                const src = URL.createObjectURL(file);

                if (selectedObject) {
                    const laidOut = resolveReplacementSize(selectedObject.props, metadata);
                    const newProps = {
                        width: laidOut.width,
                        height: laidOut.height,
                        duration: metadata.duration || undefined,
                        src
                    };
                    const cmd = new UpdatePropertyCommand(
                        selectedObject.id,
                        { 
                            width: selectedObject.props.width,
                            height: selectedObject.props.height,
                            duration: selectedObject.props.duration,
                            src: selectedObject.props.src
                        },
                        newProps,
                        DISCRETE_EDIT,
                    );
                    useHistoryStore.getState().executeCommand(cmd);
                }
            }


        } catch (error) {
            error instanceof Error ? console.error(error.message) : console.error('Failed to load asset');
        }

        setAsset(asset);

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
            'audio/*': ['.mp3', '.wav', '.ogg', '.m4a', '.aac'],
        },
        multiple: false,
    });

    const handleBrowseImages = async () => {
        try {
            const selected = await open({
                multiple: false,
                filters: [
                    {
                        name: 'Images',
                        extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'],
                    },
                ],
            });

            for (const path of selectedPaths(selected)) {
                const fileName = getFileName(path) || 'unknown';

                try {
                    // For now, we'll use convertFileSrc for consistency and memory safety
                    await processImageFromPath(path);
                } catch (error) {
                    console.error(`Error processing image ${fileName}:`, error);
                }
            }
        } catch (error) {
            console.error('Error browsing images:', error);
        }
    };

    const processImageFromPath = async (path: string) => {
        const fileName = getFileName(path) || 'unknown';

        // Replacing an existing object's asset is an import like any other, so
        // the content is verified here too. SVG is skipped for the reason the
        // uploader's own note gives: the signature table has no vector family
        // under the image class, and what makes it safe is the `<img>` it lands
        // in rather than any sanitising on this path.
        if (!fileName.toLowerCase().endsWith('.svg')) {
            const { ok, detected } = await verifyAssetSignature(path, 'image');
            if (!ok) {
                console.error(`[Assets] Refused ${fileName}: content signature is "${detected}", not an image`);
                return;
            }
        }

        const asset: AssetFile = {
            type: 'image',
            metadata: {
                size: 0,
            },
        };
        setSrcAsset(fileName);
        setAsset(asset);

        try {
            // The asset protocol only serves paths it has been explicitly
            // granted; a file picked here has never been through that.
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

            if (selectedObject) {
                const laidOut = resolveReplacementSize(selectedObject.props, { width, height });
                const newProps = {
                    width: laidOut.width,
                    height: laidOut.height,
                    duration: 0,
                    src
                };
                const cmd = new UpdatePropertyCommand(
                    selectedObject.id,
                    { 
                        width: selectedObject.props.width,
                        height: selectedObject.props.height,
                        duration: selectedObject.props.duration,
                        src: selectedObject.props.src
                    },
                    newProps,
                    DISCRETE_EDIT,
                );
                useHistoryStore.getState().executeCommand(cmd);
            }

        } catch (error) {
            error instanceof Error ? console.error(error.message) : console.error('Failed to load image');
        }

        setAsset(asset);
    };

    const handleBrowseVideos = async () => {
        try {
            const selected = await open({
                multiple: false,
                filters: [
                    {
                        name: 'Videos',
                        extensions: ['mp4', 'webm', 'mov', 'avi'],
                    },
                ],
            });

            for (const path of selectedPaths(selected)) {
                await processVideoFromPath(path);
            }
        } catch (error) {
            console.error('Error browsing videos:', error);
        }
    };

    const handleBrowseAudios = async () => {
        try {
            const selected = await open({
                multiple: false,
                filters: [
                    {
                        name: 'Audios',
                        extensions: ['mp3', 'wav', 'ogg', 'm4a', 'aac'],
                    },
                ],
            });

            for (const path of selectedPaths(selected)) {
                await processAudioFromPath(path);
            }
        } catch (error) {
            console.error('Error browsing audios:', error);
        }
    };

    const processVideoFromPath = async (path: string) => {
        const fileName = getFileName(path) || 'unknown';

        const signature = await verifyAssetSignature(path, 'video');
        if (!signature.ok) {
            console.error(`[Assets] Refused ${fileName}: content signature is "${signature.detected}", not a video`);
            return;
        }

        const asset: AssetFile = {
            type: 'video',
            metadata: {
                size: 0,
            },
        };

        setSrcAsset(fileName);
        setAsset(asset);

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


            if (selectedObject) {
                const laidOut = resolveReplacementSize(selectedObject.props, { width, height });
                const newProps = {
                    width: laidOut.width,
                    height: laidOut.height,
                    duration,
                    src
                };
                const cmd = new UpdatePropertyCommand(
                    selectedObject.id,
                    { 
                        width: selectedObject.props.width,
                        height: selectedObject.props.height,
                        duration: selectedObject.props.duration,
                        src: selectedObject.props.src
                    },
                    newProps,
                    DISCRETE_EDIT,
                );
                useHistoryStore.getState().executeCommand(cmd);
            }

        } catch (error) {
            error instanceof Error ? console.warn(error.message) : console.warn('Failed to load video');
        }

        setAsset(asset);
    };

    const processAudioFromPath = async (path: string) => {
        const fileName = getFileName(path) || 'unknown';

        const signature = await verifyAssetSignature(path, 'audio');
        if (!signature.ok) {
            console.error(`[Assets] Refused ${fileName}: content signature is "${signature.detected}", not audio`);
            return;
        }

        const asset: AssetFile = {
            type: 'audio',
            metadata: {
                size: 0,
            },
        };

        setSrcAsset(fileName);
        setAsset(asset);

        try {
            await grantAssetFiles([path]);
            const src = convertFileSrc(path);
            let duration = 0;

            try {
                const audio = document.createElement('audio');
                audio.preload = 'metadata';
                audio.src = src;

                await new Promise<void>((resolve) => {
                    const timeout = setTimeout(() => {
                        resolve();
                    }, 10000);

                    audio.onloadedmetadata = () => {
                        clearTimeout(timeout);
                        duration = audio.duration || 0;
                        resolve();
                    };

                    audio.onerror = () => {
                        clearTimeout(timeout);
                        resolve();
                    };

                    audio.load();
                });
            } catch (metadataError) {
                console.warn('Could not load audio metadata:', metadataError);
            }

            asset.metadata = {
                size: 0,
                duration,
            };

            if (selectedObject) {
                const newProps = {
                    duration,
                    src
                };
                const cmd = new UpdatePropertyCommand(
                    selectedObject.id,
                    { 
                        duration: selectedObject.props.duration,
                        src: selectedObject.props.src
                    },
                    newProps,
                    DISCRETE_EDIT,
                );
                useHistoryStore.getState().executeCommand(cmd);
            }

        } catch (error) {
            error instanceof Error ? console.warn(error.message) : console.warn('Failed to load audio');
        }

        setAsset(asset);
    };

    return (
        <Card className="h-full flex flex-col">
            <CardContent className="flex-1 flex flex-col gap-4 p-4">
                <div className="flex items-start gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-muted">
                        {assetType === 'image' && (
                            <ImageIcon className="h-5 w-5 text-muted-foreground" />
                        )}
                        {assetType === 'video' && (
                            <VideoIcon className="h-5 w-5 text-muted-foreground" />
                        )}
                        {assetType === 'audio' && (
                            <Volume2 className="h-5 w-5 text-muted-foreground" />
                        )}
                        {assetType === 'other' && (
                            <FileText className="h-5 w-5 text-muted-foreground" />
                        )}
                    </div>

                    <div className="flex-1 min-w-0 space-y-1">
                        <div className="flex items-start justify-between gap-2">
                            <p className="text-sm font-medium break-all">
                                {srcAsset}
                            </p>
                        </div>
                        {asset ? <div className="flex items-center gap-2 text-xs text-muted-foreground">
                            {(asset.type == "video" || asset.type == "image") && asset.metadata?.width && asset.metadata?.height && (
                                <span className="tabular-nums">
                                    {roundNum(asset.metadata.width, 2)} × {roundNum(asset.metadata.height, 2)}
                                </span>
                            )}
                            { (asset.type == "video" || asset.type == "audio") && asset.metadata?.duration && (
                                <span>{asset.metadata.duration.toFixed(1)}s</span>
                            )}
                        </div> : <></>}

                    </div>
                </div>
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
                        {assetType === "image" ? (
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    handleBrowseImages();
                                }}
                            >
                                <ImageIcon className="h-4 w-4 mr-2" />
                                Update Image
                            </Button>
                        ) : assetType === "video" ? (
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    handleBrowseVideos();
                                }}
                            >
                                <VideoIcon className="h-4 w-4 mr-2" />
                                Update Video
                            </Button>
                        ) : (
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    handleBrowseAudios();
                                }}
                            >
                                <Volume2 className="h-4 w-4 mr-2" />
                                Update Audio
                            </Button>
                        )}
                    </div>
                </div>
            </CardContent>
        </Card>
    );
}