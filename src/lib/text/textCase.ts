/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import type { ObjectProps } from '@/engine/Types';

/**
 * The letter casing a text object renders at.
 *
 * Kept apart from anything that draws so the measurement helper, the canvas and
 * the runtime sync manager all agree on the string without any of them pulling
 * in Konva to find out.
 */
export function applyTextTransform(text: string, transform: ObjectProps['textTransform']): string {
  switch (transform || 'capitalize') {
    case 'uppercase':
      return text.toUpperCase();
    case 'lowercase':
      return text.toLowerCase();
    case 'capitalize':
      return text
        .split(' ')
        .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
        .join(' ');
    default:
      return text;
  }
}

/** The string a text object draws: its content at its configured casing. */
export function renderedText(props: Partial<ObjectProps>): string {
  return applyTextTransform(props.text || '', props.textTransform);
}
