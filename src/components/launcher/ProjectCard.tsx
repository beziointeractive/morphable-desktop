/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { useState, useEffect, useRef } from 'react';
import { formatDistanceToNow } from 'date-fns';
import { Button } from '@/components/ui/button';
import { Copy, FolderOpen, MoreVertical, Pencil, Trash2, X } from 'lucide-react';
import type { AppSettings, Project } from '@/types/project';
import FolderIconDark from '@/assets/open-folder-dark.png';
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { openInExplorer } from '@/lib/platform/tauri';
import { IS_APPLE_PLATFORM } from '@/lib/interaction/shortcuts';

interface ProjectCardProps {
  project: Project;
  onOpen: (project: Project) => void;
  onRemove: (path: string) => void;
  onRemoveFromRecents?: (path: string) => void;
  onRename: (oldPath: string, newName: string) => Promise<boolean>;
  onDuplicate: (path: string) => void;
  appSettings: AppSettings;
}

export function ProjectCard({
  project,
  onOpen,
  onRemove,
  onRemoveFromRecents,
  onRename,
  onDuplicate,
}: ProjectCardProps) {
  const [name, setName] = useState(project.name);
  const [menuOpen, setMenuOpen] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const ignoreOpenRef = useRef(false);

  useEffect(() => {
    setName(project.name);
  }, [project.name]);

  const preventOpen = () => {
    ignoreOpenRef.current = true;
    setTimeout(() => {
      ignoreOpenRef.current = false;
    }, 300);
  };

  const handleOpenProject = () => {
    if (ignoreOpenRef.current) return;
    onOpen(project);
  };

  const handleBlur = async () => {
    setIsEditing(false);
    const trimmed = name.trim();
    if (trimmed && trimmed !== project.name) {
      try {
        const success = await onRename(project.path, trimmed);
        if (!success) {
          setName(project.name);
        }
      } catch (error) {
        console.error('Error renaming project:', error);
        setName(project.name);
      }
    } else {
      setName(project.name);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.currentTarget.blur();
    } else if (e.key === 'Escape') {
      setName(project.name);
      e.currentTarget.blur();
    }
  };

  const handleRenameSelect = (e: Event) => {
    e.preventDefault();
    preventOpen();
    setMenuOpen(false);
    setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 200);
  };

  return (
    <div className="flex flex-col items-center gap-2 w-36 transition-all duration-200">
      <div className="group/folder relative w-32 h-32 flex items-center justify-center">
        <Tooltip open={isEditing ? false : undefined}>
          <TooltipTrigger asChild>
            <div
              className="w-full h-full flex items-center justify-center rounded-2xl transition-all duration-300 cursor-pointer"
              onClick={handleOpenProject}
            >
              <img
                src={FolderIconDark}
                className="w-28 h-28 object-contain"
                alt=""
              />
            </div>
          </TooltipTrigger>
          <TooltipContent side="top" className="max-w-[320px] truncate text-[11px]">
            {project.path}
          </TooltipContent>
        </Tooltip>

        <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
          <DropdownMenuTrigger
            asChild
            onClick={(e) => {
              e.stopPropagation();
              preventOpen();
            }}
          >
            <Button
              variant="secondary"
              size="icon"
              className="absolute -top-1 -right-1 h-7 w-7 rounded-full scale-0 group-hover/folder:scale-100 data-[state=open]:scale-100 transition-transform duration-150 z-20 bg-background/90 hover:bg-background border border-border/50"
              title="Project options"
            >
              <MoreVertical className="h-3.5 w-3.5 text-foreground" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className="w-max min-w-[210px] py-1 font-light text-xs shadow-xl"
            onClick={(e) => e.stopPropagation()}
            onCloseAutoFocus={(e) => e.preventDefault()}
          >
            <DropdownMenuItem
              className="text-xs px-3 py-1.5 font-light whitespace-nowrap cursor-pointer rounded-sm"
              onSelect={() => {
                preventOpen();
                setMenuOpen(false);
                void openInExplorer(project.path);
              }}
            >
              <FolderOpen className="mr-2 h-3.5 w-3.5 shrink-0" />
              <span className="whitespace-nowrap">{IS_APPLE_PLATFORM ? 'Reveal in Finder' : 'Open in Explorer'}</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              className="text-xs px-3 py-1.5 font-light whitespace-nowrap cursor-pointer rounded-sm"
              onSelect={handleRenameSelect}
            >
              <Pencil className="mr-2 h-3.5 w-3.5 shrink-0" />
              <span className="whitespace-nowrap">Rename</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              className="text-xs px-3 py-1.5 font-light whitespace-nowrap cursor-pointer rounded-sm"
              onSelect={() => {
                preventOpen();
                setMenuOpen(false);
                onDuplicate(project.path);
              }}
            >
              <Copy className="mr-2 h-3.5 w-3.5 shrink-0" />
              <span className="whitespace-nowrap">Duplicate</span>
            </DropdownMenuItem>
            <DropdownMenuSeparator className="my-1 h-px bg-border/60" />
            <DropdownMenuItem
              className="text-xs px-3 py-1.5 font-light whitespace-nowrap cursor-pointer rounded-sm"
              onSelect={() => {
                preventOpen();
                setMenuOpen(false);
                onRemoveFromRecents?.(project.path);
              }}
            >
              <X className="mr-2 h-3.5 w-3.5 shrink-0" />
              <span className="whitespace-nowrap">Remove from Recents</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              variant="destructive"
              className="text-xs px-3 py-1.5 font-light whitespace-nowrap cursor-pointer rounded-sm text-destructive focus:text-destructive"
              onSelect={() => {
                preventOpen();
                setMenuOpen(false);
                onRemove(project.path);
              }}
            >
              <Trash2 className="mr-2 h-3.5 w-3.5 shrink-0" />
              <span className="whitespace-nowrap">Delete</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="text-center w-full px-1">
        <input
          ref={inputRef}
          type="text"
          value={name}
          onFocus={() => setIsEditing(true)}
          onChange={(e) => setName(e.target.value)}
          onBlur={handleBlur}
          onKeyDown={handleKeyDown}
          onClick={(e) => e.stopPropagation()}
          className="bg-transparent border border-transparent hover:border-muted-foreground/30 focus:border-primary focus:bg-background focus:ring-1 focus:ring-primary text-sm font-semibold text-center px-1.5 py-0.5 text-foreground dark:text-accent-foreground w-full focus:outline-none truncate cursor-text rounded transition-all"
        />
        <p
          className="mt-0.5 text-[10px] text-muted-foreground/70 font-medium cursor-pointer hover:text-muted-foreground transition-colors"
          onClick={handleOpenProject}
        >
          {formatDistanceToNow(new Date(project.lastOpened), { addSuffix: true })}
        </p>
      </div>
    </div>
  );
}
