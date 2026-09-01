/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { Progress } from '@/components/ui/progress';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { CheckCircle2, AlertCircle, Loader2, XCircle } from 'lucide-react';
import type { ExportProgress } from '@/engine/Types';

type ExportStatus = ExportProgress['status'];

/**
 * One entry per status, deliberately.
 *
 * This was a `switch` with a `default` arm, and the default read "Ready to
 * export" — so cancelling an export showed the idle heading above the
 * cancellation message. A total record cannot silently absorb a new status: the
 * compiler names the missing arm.
 */
const STATUS_TEXT: Record<ExportStatus, string> = {
  idle: 'Ready to export',
  rendering: 'Rendering frames...',
  encoding: 'Encoding video...',
  complete: 'Export complete!',
  error: 'Export failed',
  cancelling: 'Cancelling export...',
  cancelled: 'Export cancelled',
};

interface ProgressBarProps {
  progress: ExportProgress;
}

export function ProgressBar({ progress }: ProgressBarProps) {
  const getStatusIcon = () => {
    switch (progress.status) {
      case 'rendering':
      case 'encoding':
      case 'cancelling':
        return <Loader2 className="h-4 w-4 animate-spin" />;
      case 'complete':
        return <CheckCircle2 className="h-4 w-4 text-green-500" />;
      case 'error':
        return <AlertCircle className="h-4 w-4 text-destructive" />;
      case 'cancelled':
        return <XCircle className="h-4 w-4 text-muted-foreground" />;
      case 'idle':
        return null;
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm flex items-center gap-2">
          {getStatusIcon()}
          {STATUS_TEXT[progress.status]}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {progress.status !== 'idle' && (
          <>
            <Progress value={progress.progress} />
            
            <div className="text-sm text-muted-foreground">
              {progress.status === 'rendering' && (
                <p>
                  Frame {progress.currentFrame} of {progress.totalFrames} (
                  {progress.progress.toFixed(1)}%)
                </p>
              )}
              {progress.message && <p className="mt-1">{progress.message}</p>}
            </div>

            {progress.status === 'complete' && progress.outputPath && (
              <Alert>
                <CheckCircle2 className="h-4 w-4" />
                <AlertDescription>
                  Saved to: {progress.outputPath}
                </AlertDescription>
              </Alert>
            )}

            {progress.status === 'error' && (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription>
                  {progress.message || 'An error occurred during export'}
                </AlertDescription>
              </Alert>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}