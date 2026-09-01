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
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type { ExportFormat } from '@/engine/Types';

interface Format {
  id: ExportFormat;
  name: string;
  description: string;
  extension: string;
}

const formats: Format[] = [
  {
    id: 'mp4',
    name: 'MP4 (H.264)',
    description: 'Best for web and social media. Widely compatible.',
    extension: 'mp4',
  },
  {
    id: 'webm',
    name: 'WebM (VP9)',
    description: 'Modern web format with excellent compression.',
    extension: 'webm',
  },
  {
    id: 'mov',
    name: 'MOV (H.264)',
    description: 'QuickTime container for editing suites. Same video as MP4.',
    extension: 'mov',
  }
];

interface FormatSelectorProps {
  value: ExportFormat;
  onValueChange: (value: ExportFormat) => void;
}

export function FormatSelector({ value, onValueChange }: FormatSelectorProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm">Select Format</CardTitle>
        <CardDescription className="text-xs">
          Choose the best format for your use case
        </CardDescription>
      </CardHeader>
      <CardContent>
        <RadioGroup value={value} onValueChange={onValueChange}>
          <div className="space-y-3">
            {formats.map((format) => (
              <div
                key={format.id}
                className="flex items-start space-x-3 space-y-0 rounded-md border p-4 hover:bg-accent cursor-pointer"
                onClick={() => onValueChange(format.id)}
              >
                <RadioGroupItem value={format.id} id={format.id} />
                <div className="flex-1 space-y-1">
                  <Label
                    htmlFor={format.id}
                    className="text-sm font-medium cursor-pointer"
                  >
                    {format.name}
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    {format.description}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </RadioGroup>
      </CardContent>
    </Card>
  );
}