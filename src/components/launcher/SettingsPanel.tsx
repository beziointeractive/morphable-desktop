/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { Label } from '@/components/ui/label';
import { NumberInput } from '@/components/ui/number-input';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { useSettings } from '@/hooks/useSettings';
import type { AppSettings } from '@/types/project';

const MS_PER_MINUTE = 60000;

interface SettingsPanelProps {
  onSettingChange?: <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => void;
}

export function SettingsPanel({ onSettingChange }: SettingsPanelProps) {
  const { appSettings, updateSetting } = useSettings();

  const handleChange = async <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    const success = await updateSetting(key, value);
    if (success) {
      onSettingChange?.(key, value);
    } else {
      console.error(`Failed to save setting "${key}"`);
    }
  };

  return (
    <div className="space-y-8 max-w-3xl">
      <div className="space-y-4">
        <div className="px-1">
          <h3 className="text-[13px] font-semibold uppercase tracking-wider text-muted-foreground">General</h3>
          <p className="text-[13px] text-muted-foreground/70 mt-1">Configure general application settings</p>
        </div>
        
        <div className="bg-card/50 text-card-foreground border border-border/40 rounded-xl overflow-hidden shadow-sm backdrop-blur-sm">
          <div className="flex items-center justify-between p-4 hover:bg-accent/50 transition-colors">
            <div className="space-y-0.5">
              <Label htmlFor="theme" className="text-sm font-medium">Theme</Label>
              <p className="text-[13px] text-muted-foreground">Select your preferred color theme</p>
            </div>
            <Select
              value={appSettings.theme}
              onValueChange={(value) => handleChange('theme', value as 'dark' | 'light')}
            >
              <SelectTrigger className="w-32 h-9 bg-background/50">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="dark">Dark</SelectItem>
                <SelectItem value="light">Light</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <Separator className="bg-border/40" />

          <div className="flex items-center justify-between p-4 hover:bg-accent/50 transition-colors">
            <div className="space-y-0.5">
              <Label htmlFor="autoSave" className="text-sm font-medium">Auto-save</Label>
              <p className="text-[13px] text-muted-foreground">Automatically save your work</p>
            </div>
            <Switch
              id="autoSave"
              checked={appSettings.autoSave}
              onCheckedChange={(checked) => handleChange('autoSave', checked)}
            />
          </div>

          {appSettings.autoSave && (
            <>
              <Separator className="bg-border/40" />
              <div className="flex items-center justify-between p-4 hover:bg-accent/50 transition-colors">
                <div className="space-y-0.5">
                  <Label htmlFor="autoSaveInterval" className="text-sm font-medium">Auto-save interval</Label>
                  <p className="text-[13px] text-muted-foreground">Minutes between saves</p>
                </div>
                <NumberInput
                  id="autoSaveInterval"
                  type="number"
                  className="w-32 h-9 text-right text-sm bg-background/50"
                  value={appSettings.autoSaveInterval / MS_PER_MINUTE}
                  onChange={(e) => handleChange('autoSaveInterval', parseInt(e.target.value) * MS_PER_MINUTE)}
                  min={1}
                  max={60}
                />
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}