/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { Dialog, DialogOverlay, DialogPortal, DialogTitle } from '@/components/ui/dialog';
import { APP_NAME, APP_VERSION } from '@/lib/core/constants';
import VersionImage from '@/assets/version_1.0_full.jpg';

interface AboutDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function AboutDialog({ open, onOpenChange }: AboutDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPortal>
        <DialogOverlay />
        <DialogPrimitive.Content
          className="data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 fixed top-[50%] left-[50%] z-50 w-[688px] max-w-[calc(100%-2rem)] translate-x-[-50%] translate-y-[-50%] overflow-hidden rounded-lg shadow-lg duration-200 outline-none"
        >
          <DialogTitle className="sr-only">About {APP_NAME}</DialogTitle>
          <img src={VersionImage} alt="" className="block w-full h-auto select-none" draggable={false} />
          <DialogPrimitive.Close
            className="absolute top-3 right-3 rounded-sm p-1 text-white/70 transition-colors hover:text-white focus:outline-none"
            title="Close"
          >
            <X className="h-5 w-5 hover:cursor-pointer" />
            <span className="sr-only">Close</span>
          </DialogPrimitive.Close>
          <div className="absolute bottom-3 left-4 flex flex-col gap-0.5 text-white">
            <span className="text-xs text-white/70">Uses FFmpeg, licensed under the GNU General Public License.</span>
            <div className="flex items-baseline gap-2">
              <span className="text-xs text-white/70">{APP_VERSION}</span>
              <span className="text-xs text-white/70">&copy; {new Date().getFullYear()} Bezio Interactive</span>
            </div>
          </div>
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
}
