/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { Button } from "@/components/ui/button";
import { SaveAll } from "lucide-react";
import { ProjectSettings as TProjectSettings } from "@/types/project";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AspectRatio, WINDOW_EVENTS, WINDOW_LABELS } from "@/lib/core/constants";
import { sendToWindow } from "@/lib/platform/tauri";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { NumberInput } from "@/components/ui/number-input";
import { ColorField } from "@/components/editor/property/ColorField";
import { useSettings } from "@/hooks/useSettings";
import { useWindowReveal } from "@/hooks/useWindowReveal";
import { ScrollArea } from "@/components/ui/scroll-area";
import { NumericSliderField } from "@/components/editor/property/NumericSliderField";
import { normaliseProjectSettings } from "@/lib/project/projectSettings";
import { MIN_SCENE_SECONDS, durationFromSeconds } from "@/lib/scene/sceneDimensions";

export function ProjectSettings() {
    const [projectSettings, setProjectSettings] = useState<Required<TProjectSettings>>(
        () => normaliseProjectSettings(undefined),
    );
    const [isLoading, setIsLoading] = useState(true);
    const { appSettings, themeReady } = useSettings();
    useWindowReveal(themeReady && !isLoading);

    useEffect(() => {
        let unlistenLoad: (() => void) | undefined;
        let isSubscribed = true;

        const setupListeners = async () => {
            try {
                unlistenLoad = await listen(WINDOW_EVENTS.loadProjectSettings, async (event) => {
                    try {
                        if (event.payload && isSubscribed) {
                            setProjectSettings(normaliseProjectSettings(event.payload as Partial<TProjectSettings>));
                            setIsLoading(false);
                        }
                    } catch (err) {
                        console.error('Error setting project settings:', err);
                    }
                });

                // Only now that the listener is live is it safe to ask. The
                // editor cannot know when this window became able to receive,
                // so anything it sent on its own initiative could arrive before
                // the line above ran and be dropped — which left the window
                // showing defaults rather than the project's own settings.
                await sendToWindow(WINDOW_LABELS.editor, WINDOW_EVENTS.requestProjectSettings, {});
            } catch (err) {
                console.error('Error setting up listeners:', err);
            }
        };

        setupListeners();

        return () => {
            isSubscribed = false;
            if (unlistenLoad) unlistenLoad();
        };
    }, []);

    const onSaveSettings = async () => {
        try {
            const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
            const editorWindow = await WebviewWindow.getByLabel(WINDOW_LABELS.editor);

            if (editorWindow) {
                await editorWindow.emit(WINDOW_EVENTS.saveProjectSettings, projectSettings);
            }

            const selfWin = await WebviewWindow.getByLabel(WINDOW_LABELS.projectSettings);
            if (selfWin) {
                await selfWin.hide();
            }
        } catch (error) {
            console.error('[ProjectSettings] Save failed:', error);
        }
    }

    if (isLoading) {
        return (
            <div className={`flex h-screen items-center justify-center bg-background ${appSettings.theme} dark:text-accent-foreground`}>
                <div className="text-center">
                    <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent mx-auto mb-4" />
                    <p className="text-sm text-muted-foreground">Loading Project Settings...</p>
                </div>
            </div>
        );
    }


    return (
        <div className={`flex h-screen flex-col bg-background ${appSettings.theme}`} onContextMenu={(e) => e.preventDefault()}>
            <ScrollArea className="flex-1 min-h-0 p-4 dark:text-accent-foreground">
                <div className="mx-auto max-w-2xl space-y-4 pr-3">
                    <div className="flex items-center justify-between">
                        <div className="space-y-0.5">
                            <Label htmlFor="theme">Aspect Ratio</Label>
                            <p className="text-sm text-muted-foreground">
                                Select your workspace dimensions
                            </p>
                        </div>
                        <Select
                            value={projectSettings?.aspectRatio}
                            onValueChange={(value) => setProjectSettings({ ...projectSettings, aspectRatio: value as AspectRatio })}
                        >
                            <SelectTrigger className="h-8">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value={"youtube_video"}>Youtube Video (16:9)</SelectItem>
                                <SelectItem value={"tiktok_video"}>Tiktok Video (9:16)</SelectItem>
                                <SelectItem value={"instagram_potrait"}>Instagram Potrait (3:4)</SelectItem>
                                <SelectItem value={"instagram_post"}>Instagram Post (1:1)</SelectItem>
                            </SelectContent>
                        </Select>
                    </div>
                    <Separator />
                    <div className="flex items-center justify-between">
                        <div className="space-y-0.5">
                            <Label htmlFor="backgroundColor">Canvas background</Label>
                            <p className="text-sm text-muted-foreground">
                                Fill behind the scene, and what the export is composited over
                            </p>
                        </div>
                        <ColorField
                            className="w-44 shrink-0"
                            id="backgroundColor"
                            value={projectSettings.backgroundColor}
                            onChange={(hex) => setProjectSettings({ ...projectSettings, backgroundColor: hex })}
                            swatchClassName="h-9 w-14"
                            textClassName="h-9 flex-1 text-xs uppercase tabular-nums"
                        />
                    </div>

                    <Separator />

                    <div className="flex items-center justify-between">
                        <div className="space-y-0.5">
                            <Label htmlFor="workspaceColor">Workspace background</Label>
                            <p className="text-sm text-muted-foreground">
                                Area around the canvas in the editor. Not part of the export
                            </p>
                        </div>
                        <ColorField
                            className="w-44 shrink-0"
                            id="workspaceColor"
                            value={projectSettings.workspaceColor}
                            onChange={(hex) => setProjectSettings({ ...projectSettings, workspaceColor: hex })}
                            swatchClassName="h-9 w-14"
                            textClassName="h-9 flex-1 text-xs uppercase tabular-nums"
                        />
                    </div>

                    <Separator />
                    <div className="space-y-2">
                        <Label htmlFor="defaultFPS">Default Frames Per Second</Label>
                        <Select
                            value={projectSettings?.defaultFPS.toString()}
                            onValueChange={(value) => setProjectSettings({ ...projectSettings, defaultFPS: Number(value) })}
                        >
                            <SelectTrigger className="w-full h-8">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="15">15 FPS</SelectItem>
                                <SelectItem value="25">25 FPS</SelectItem>
                                <SelectItem value="30">30 FPS</SelectItem>
                                <SelectItem value="60">60 FPS</SelectItem>
                                <SelectItem value="120">120 FPS</SelectItem>
                            </SelectContent>
                        </Select>
                    </div>

                    <Separator />

                    <div className="space-y-2">
                        <Label htmlFor="defaultDuration">Video duration (Seconds)</Label>
                        <NumberInput
                            className="h-8 text-sm"
                            id="defaultDuration"
                            type="number"
                            value={projectSettings.defaultDuration / 1000}
                            onChange={(e) =>
                                setProjectSettings({ ...projectSettings, defaultDuration: durationFromSeconds(e.target.value) })
                            }
                            min={MIN_SCENE_SECONDS}
                        />
                    </div>

                    <Separator />

                    <div className="flex items-center justify-between">
                        <div className="space-y-0.5">
                            <Label htmlFor="gridSnap">Snap to grid</Label>
                            <p className="text-sm text-muted-foreground">
                                Snap objects to grid when moving
                            </p>
                        </div>
                        <Switch
                            id="gridSnap"
                            checked={projectSettings.gridSnap}
                            onCheckedChange={(checked) => setProjectSettings({ ...projectSettings, gridSnap: checked })}
                        />
                    </div>

                    <Separator />

                    <div className="flex items-center justify-between">
                        <div className="space-y-0.5">
                            <Label htmlFor="showSnapGuides">Snap guides</Label>
                            <p className="text-sm text-muted-foreground">
                                Show alignment snap lines and markers when moving objects or editing paths
                            </p>
                        </div>
                        <Switch
                            id="showSnapGuides"
                            checked={projectSettings.showSnapGuides}
                            onCheckedChange={(checked) => setProjectSettings({ ...projectSettings, showSnapGuides: checked })}
                        />
                    </div>

                    <Separator />

                    <div className="flex items-center justify-between">
                        <div className="space-y-0.5">
                            <Label htmlFor="showGrid">Show grid</Label>
                            <p className="text-sm text-muted-foreground">
                                Display grid overlay on the canvas
                            </p>
                        </div>
                        <Switch
                            id="showGrid"
                            checked={projectSettings.showGrid}
                            onCheckedChange={(checked) => setProjectSettings({ ...projectSettings, showGrid: checked })}
                        />
                    </div>

                    {projectSettings.showGrid && (
                        <>
                            <div className="flex items-center justify-between">
                                <div className="space-y-0.5">
                                    <Label htmlFor="gridColor">Grid color</Label>
                                    <p className="text-sm text-muted-foreground">
                                        Pick a shade that reads against the canvas background
                                    </p>
                                </div>
                                <ColorField
                                    className="w-44 shrink-0"
                                    id="gridColor"
                                    value={projectSettings.gridColor}
                                    onChange={(hex) => setProjectSettings({ ...projectSettings, gridColor: hex })}
                                    swatchClassName="h-9 w-14"
                                    textClassName="h-9 flex-1 text-xs uppercase tabular-nums"
                                />
                            </div>
                            <div className="flex items-center justify-between">
                                <div className="space-y-0.5">
                                    <Label htmlFor="gridSize">Grid size (px)</Label>
                                    <p className="text-sm text-muted-foreground">
                                        Grid sizing on the canvas
                                    </p>
                                </div>
                                <NumberInput
                                    className="h-8 w-38 shrink-0 rounded-md text-sm"
                                    id="gridSize"
                                    type="number"
                                    value={projectSettings.gridSize}
                                    onChange={(e) =>
                                        setProjectSettings({ ...projectSettings, gridSize: parseInt(e.target.value) || 20 })
                                    }
                                    min={5}
                                    max={100}
                                />
                            </div>
                            <NumericSliderField
                                id="gridOpacity"
                                label="Grid opacity"
                                value={projectSettings.gridOpacity}
                                onChange={(value) =>
                                    setProjectSettings({ ...projectSettings, gridOpacity: value })
                                }
                                min={0.05}
                                max={1}
                                step={0.05}
                                displayScale={100}
                                unit="%"
                                inputStep={1}
                                clamp
                                labelClassName=""
                                readoutClassName="text-sm text-muted-foreground tabular-nums"
                                inputClassName="h-9 w-20"
                            />
                        </>
                    )}

                    <Separator />

                    <div className="flex items-center justify-between">
                        <div className="space-y-0.5">
                            <Label htmlFor="clipToCanvas">Clip to canvas while editing</Label>
                            <p className="text-sm text-muted-foreground">
                                Hide whatever falls outside the canvas in edit mode
                            </p>
                        </div>
                        <Switch
                            id="clipToCanvas"
                            checked={projectSettings.clipToCanvas}
                            onCheckedChange={(checked) => setProjectSettings({ ...projectSettings, clipToCanvas: checked })}
                        />
                    </div>

                    <Separator />

                    <div className="flex items-center justify-between">
                        <div className="space-y-0.5">
                            <Label htmlFor="showGhostPreview">Animation ghost preview</Label>
                            <p className="text-sm text-muted-foreground">
                                Show a ghost clone of the object at its animation target position
                            </p>
                        </div>
                        <Switch
                            id="showGhostPreview"
                            checked={projectSettings.showGhostPreview}
                            onCheckedChange={(checked) => setProjectSettings({ ...projectSettings, showGhostPreview: checked })}
                        />
                    </div>

                </div>
            </ScrollArea>

            <div className="border-t p-4">
                <div className="mx-auto max-w-2xl flex gap-2">
                    <Button className="flex-1" variant="default" onClick={() => onSaveSettings()}>
                        <SaveAll className="mr-2 h-4 w-4" />
                        Save Settings
                    </Button>
                </div>
            </div>
        </div>
    );
}