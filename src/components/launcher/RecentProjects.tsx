/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { ScrollArea } from '@/components/ui/scroll-area';
import { Folder } from 'lucide-react';
import type { AppSettings, Project } from '@/types/project';
import { ProjectCard } from './ProjectCard';

interface RecentProjectsProps {
  projects: Project[];
  onOpen: (project: Project) => void;
  onRemove: (path: string) => void;
  onRemoveFromRecents?: (path: string) => void;
  onRename: (oldPath: string, newName: string) => Promise<boolean>;
  onDuplicate: (path: string) => void;
  /** True when a search is narrowing the list, so an empty one says why. */
  isFiltered?: boolean;
  appSettings: AppSettings;
}

export function RecentProjects({
  projects,
  onOpen,
  onRemove,
  onRemoveFromRecents,
  onRename,
  onDuplicate,
  isFiltered = false,
  appSettings,
}: RecentProjectsProps) {

  if (projects.length === 0) {
    return (
      <div className="flex h-full min-h-64 items-center justify-center">
        <div className="text-center">
          <Folder className="mx-auto h-12 w-12 text-muted-foreground" />
          {/* A filtered list that came back empty has projects behind it, and
              saying there are none reads as though they had been lost. */}
          <p className="mt-2 text-sm text-muted-foreground">
            {isFiltered ? 'No projects match your search' : 'No recent projects'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <ScrollArea className="min-h-0 flex-1">
      <div className="flex flex-wrap gap-x-8 gap-y-10 px-4 pb-4 pt-6 justify-start">
        {projects.map((project) => (
          <ProjectCard
            key={project.path}
            project={project}
            onOpen={onOpen}
            onRemove={onRemove}
            onRemoveFromRecents={onRemoveFromRecents}
            onRename={onRename}
            onDuplicate={onDuplicate}
            appSettings={appSettings}
          />
        ))}
      </div>
    </ScrollArea>
  );
}
