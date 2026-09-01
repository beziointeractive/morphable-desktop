/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import * as React from "react"
import { Search, X } from "lucide-react"

import { Input } from "@/components/ui/input"
import { cn } from "@/lib/core/utils"

/**
 * The filter box the panels share: a magnifier, the field, and a way out.
 *
 * Every panel that filters a list had grown its own copy of this — the same
 * absolutely positioned icon over the same input, three times — and the copies
 * had already drifted on padding. It is one component so that a change to how
 * searching looks or behaves lands everywhere at once.
 *
 * Clearing is offered twice on purpose. The button is the one a pointer finds,
 * and Escape is the one a hand already on the keyboard reaches for; a filter
 * left on by accident hides rows that look simply missing, so getting out of
 * one should not take aim.
 */

export interface SearchInputProps {
  value: string
  /** Given the new query, and the empty string when it is cleared. */
  onChange: (value: string) => void
  placeholder?: string
  /** Layout classes for the field as a whole — its width, how it flexes. */
  className?: string
  /** Classes for the input: its height and text. */
  inputClassName?: string
  "aria-label"?: string
}

export function SearchInput({
  value,
  onChange,
  placeholder,
  className,
  inputClassName,
  "aria-label": ariaLabel,
}: SearchInputProps) {
  const inputRef = React.useRef<HTMLInputElement>(null)

  const clear = () => {
    onChange("")
    // Focus stays in the box: clearing is nearly always the start of typing
    // something else, not the end of searching.
    inputRef.current?.focus()
  }

  return (
    <div className={cn("relative", className)}>
      <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 opacity-50 pointer-events-none" />
      <Input
        ref={inputRef}
        type="text"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || !value) return
          // Kept off the rest of the app: Escape also leaves a rename, drops a
          // selection and ends a drag, and none of that is being asked for.
          event.stopPropagation()
          clear()
        }}
        placeholder={placeholder}
        aria-label={ariaLabel}
        spellCheck={false}
        className={cn("pl-8", value && "pr-7", inputClassName)}
      />
      {value && (
        <button
          type="button"
          onClick={clear}
          title="Clear search"
          aria-label="Clear search"
          className={cn(
            "absolute right-1 top-1/2 -translate-y-1/2 flex items-center justify-center",
            "rounded-[2px] p-0.5 cursor-pointer text-muted-foreground",
            "hover:text-foreground hover:bg-accent/60 transition-colors",
          )}
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  )
}
