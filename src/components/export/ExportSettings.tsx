/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useState } from 'react';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { NumberInput } from '@/components/ui/number-input';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Slider } from '@/components/ui/slider';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { FolderOpen, ChevronDown } from 'lucide-react';
import { save } from '@tauri-apps/plugin-dialog';
import { Switch } from '@/components/ui/switch';
import { ColorField } from '@/components/editor/property/ColorField';
import type { ExportSettings as ExportSettingsType } from '@/engine/Types';
import { aspectDimensions } from '@/lib/scene/sceneDimensions';
import { EXPORT_FORMAT_EXTENSION, withExportExtension } from '@/lib/export/exportEncoding';
import { CUSTOM_RESOLUTION_ID, matchResolution, resolutionOptions } from '@/lib/export/exportResolutions';

interface ExportSettingsProps {
  settings: ExportSettingsType;
  onSettingsChange: (settings: ExportSettingsType) => void;
}

export function ExportSettings({ settings, onSettingsChange }: ExportSettingsProps) {
  const [showAdvanced, setShowAdvanced] = useState(false);

  const handleBrowseOutput = async () => {
    try {
      const extension = EXPORT_FORMAT_EXTENSION[settings.format];
      const path = await save({
        filters: [{ name: `Video (.${extension})`, extensions: [extension] }],
      });

      if (path) {
        // The dialog does not always append the filter's extension, and the
        // field below is free text, so the format decides the extension.
        onSettingsChange({ ...settings, outputPath: withExportExtension(path, settings.format) });
      }
    } catch (error) {
      console.error('Error selecting output path:', error);
    }
  };

  const updateSetting = <K extends keyof ExportSettingsType>(
    key: K,
    value: ExportSettingsType[K]
  ) => {
    const nextSettings = { ...settings, [key]: value };
    if (key === 'fps' && settings.totalDuration) {
      nextSettings.endFrame = Math.round((settings.totalDuration / 1000) * (value as number));
    }
    onSettingsChange(nextSettings);
  };

  const baseDimensions = aspectDimensions(settings.aspectRatio);

  const resolutions = resolutionOptions(baseDimensions);
  const currentResId = matchResolution(resolutions, settings.width, settings.height);

  const handleResolutionChange = (resId: string) => {
    const selected = resolutions.find(r => r.id === resId);
    if (selected) {
      onSettingsChange({ ...settings, width: selected.width, height: selected.height });
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Video Settings</CardTitle>
          <CardDescription className="text-xs">
            Choose output resolution, frame rate, and quality
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="resolution" className="text-xs">Resolution</Label>
            <Select
              value={currentResId}
              onValueChange={handleResolutionChange}
            >
              <SelectTrigger id="resolution" className='w-full'>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {/* Only while it is what the export actually is. Offering it as
                    a choice would be offering to change nothing. */}
                {currentResId === CUSTOM_RESOLUTION_ID && (
                  <SelectItem value={CUSTOM_RESOLUTION_ID}>Custom</SelectItem>
                )}
                {resolutions.map(res => (
                  <SelectItem key={res.id} value={res.id}>
                    {res.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              Dimensions: <span className="font-mono">{settings.width} × {settings.height}</span>
            </p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="fps" className="text-xs">Frame Rate (FPS)</Label>
            <Select
              value={settings.fps.toString()}
              onValueChange={(val) => updateSetting('fps', parseInt(val) || 30)}
            >
              <SelectTrigger id="fps" className='w-full'>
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

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="quality" className="text-xs">Quality</Label>
              <span className="text-xs text-muted-foreground">{settings.quality}%</span>
            </div>
            <Slider
              id="quality"
              value={[settings.quality]}
              onValueChange={([value]) => updateSetting('quality', value)}
              min={1}
              max={100}
              step={1}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Output</CardTitle>
          <CardDescription className="text-xs">
            Select where to save the exported file
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="outputPath" className="text-xs">Output Path</Label>
            <div className="flex gap-2 items-center">
              <Input
                className="h-8 text-sm"
                id="outputPath"
                type="text"
                value={settings.outputPath}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => updateSetting('outputPath', e.target.value)}
                placeholder="Select output location..."
                readOnly
              />
              <Button variant="outline" size="icon-sm" onClick={handleBrowseOutput}>
                <FolderOpen className="h-4 w-4" />
              </Button>
            </div>
          </div>

          <div className="pt-2">
            <button
              type="button"
              className="flex items-center justify-between w-full py-2 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
              onClick={() => setShowAdvanced(!showAdvanced)}
            >
              <span>Advanced Options</span>
              <ChevronDown
                className={`h-4 w-4 transition-transform duration-200 ${showAdvanced ? 'transform rotate-180' : ''
                  }`}
              />
            </button>
          </div>

          {showAdvanced && (
            <div className="space-y-4 border-t pt-3 mt-2 border-dashed">
              <div className="space-y-2">
                <Label htmlFor="startFrame" className="text-xs">Start Frame</Label>
                <NumberInput
                  className="h-8 text-sm"
                  id="startFrame"
                  type="number"
                  value={settings.startFrame || 0}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => updateSetting('startFrame', parseInt(e.target.value) || 0)}
                  min={0}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="endFrame" className="text-xs">End Frame</Label>
                <NumberInput
                  className="h-8 text-sm"
                  id="endFrame"
                  type="number"
                  value={settings.endFrame !== undefined ? settings.endFrame : ''}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                    // Undefined for an emptied box, never zero: zero is a real
                    // frame number and reading it as "unset" exported the whole
                    // project.
                    const typed = parseInt(e.target.value, 10);
                    updateSetting('endFrame', Number.isFinite(typed) ? typed : undefined);
                  }}
                  min={0}
                />
              </div>
            </div>
          )}

          {(
            <div className="flex items-center justify-between space-y-2 pt-2 border-t border-dashed">
              <div className="space-y-0.5">
                <Label htmlFor="includeAudio" className="text-xs">Include Audio</Label>
                <p className="text-xs text-muted-foreground">Export audio from audio and video objects</p>
              </div>
              <Switch
                id="includeAudio"
                checked={settings.includeAudio !== false}
                onCheckedChange={(checked) => updateSetting('includeAudio', checked)}
              />
            </div>
          )}

          <ColorField
            id="backgroundColor"
            label="Background Color"
            className="space-y-2"
            labelClassName="text-xs"
            value={settings.backgroundColor || '#000000'}
            onChange={(hex) => updateSetting('backgroundColor', hex)}
            swatchClassName="h-8 w-20"
            textClassName="h-8 flex-1 text-sm uppercase tabular-nums"
          />
        </CardContent>
      </Card>
    </div>
  );
}