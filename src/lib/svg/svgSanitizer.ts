/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */

/**
 * Sanitisation of untrusted SVG markup.
 *
 * SVG is an XML dialect that permits script elements, event-handler attributes,
 * external entity declarations and remote resource references. Morphable embeds
 * imported markup directly in the project document, so a shared `.mrp` file can
 * carry executable content inside a field the format treats as opaque data.
 *
 * The rendering path already provides a substantial baseline: markup is
 * rasterised into an offscreen canvas rather than inserted into the live
 * document, so script elements are never attached to a document and never
 * execute. This module is defence in depth on top of that. It protects against
 * a future change that inserts SVG into the document, and against parser
 * differentials where the rasteriser's reading of malformed markup diverges
 * from a browser parser's.
 *
 * Removal is preferred to escaping throughout: an element that cannot execute
 * is safer than one that has been made to look inert.
 */

/** Elements that carry or fetch executable content. */
const FORBIDDEN_ELEMENTS = [
  'script',
  'foreignObject',
  'iframe',
  'embed',
  'object',
  'audio',
  'video',
  'animate',
  'set',
  'handler',
];

/** Attribute prefixes and names that bind behaviour rather than appearance. */
const FORBIDDEN_ATTR_PATTERNS: RegExp[] = [
  // Every on* event handler, quoted or bare.
  /\son[a-z-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi,
  // Legacy scripting hooks.
  /\s(?:xlink:)?href\s*=\s*(?:"\s*javascript:[^"]*"|'\s*javascript:[^']*')/gi,
  /\sstyle\s*=\s*(?:"[^"]*expression\([^"]*"|'[^']*expression\([^']*')/gi,
];

/** Doctype and entity declarations, the XXE vector. */
const DOCTYPE_PATTERN = /<!DOCTYPE[^>]*(?:\[[\s\S]*?\])?\s*>/gi;
const ENTITY_PATTERN = /<!ENTITY[\s\S]*?>/gi;
const PROCESSING_INSTRUCTION_PATTERN = /<\?(?!xml\s)[\s\S]*?\?>/gi;
const COMMENT_PATTERN = /<!--[\s\S]*?-->/g;

export interface SanitizeReport {
  /** Markup with every forbidden construct removed. */
  markup: string;
  /** Constructs that were removed, for reporting to the user or the log. */
  removed: string[];
}

function stripElement(source: string, tag: string): { output: string; removed: boolean } {
  // Paired form, including any content between the tags.
  const paired = new RegExp(`<\\s*${tag}\\b[\\s\\S]*?<\\s*/\\s*${tag}\\s*>`, 'gi');
  // Self-closing or unterminated form.
  const single = new RegExp(`<\\s*${tag}\\b[^>]*/?>`, 'gi');

  let removed = false;
  let output = source.replace(paired, () => {
    removed = true;
    return '';
  });
  output = output.replace(single, () => {
    removed = true;
    return '';
  });

  return { output, removed };
}

/**
 * Remove executable and external-reference constructs from SVG markup.
 *
 * Returns the cleaned markup together with a list of what was removed, so the
 * caller can decide whether to warn. The function never throws; markup it
 * cannot parse is returned stripped of everything it recognised as dangerous.
 */
export function sanitizeSvg(source: string): SanitizeReport {
  const removed: string[] = [];

  if (typeof source !== 'string' || source.length === 0) {
    return { markup: '', removed: [] };
  }

  let output = source;

  // 1. Declarations and instructions that execute or fetch before parsing.
  if (DOCTYPE_PATTERN.test(output)) removed.push('doctype declaration');
  output = output.replace(DOCTYPE_PATTERN, '');

  if (ENTITY_PATTERN.test(output)) removed.push('entity declaration');
  output = output.replace(ENTITY_PATTERN, '');

  if (PROCESSING_INSTRUCTION_PATTERN.test(output)) removed.push('processing instruction');
  output = output.replace(PROCESSING_INSTRUCTION_PATTERN, '');

  // Comments can conceal markup that a differing parser would resurrect.
  output = output.replace(COMMENT_PATTERN, '');

  // 2. Elements carrying behaviour or fetching remote content.
  for (const tag of FORBIDDEN_ELEMENTS) {
    const result = stripElement(output, tag);
    output = result.output;
    if (result.removed) removed.push(`<${tag}> element`);
  }

  // 3. Behavioural attributes on surviving elements.
  for (const pattern of FORBIDDEN_ATTR_PATTERNS) {
    if (pattern.test(output)) removed.push('event handler or script attribute');
    output = output.replace(pattern, '');
  }

  // 4. References that would make the renderer fetch something. Local data:
  //    URIs are retained because embedded raster content is legitimate and
  //    carries no fetch.
  //
  //    Three things the first version of this let through, all of which reach
  //    `canvg`, which loads an `<image>` by assigning to `img.src`:
  //
  //      - a leading space inside the quotes. HTML trims whitespace before it
  //        parses a URL, so `href=" https://host/x.png"` fetches exactly as the
  //        untrimmed form does, and the pattern anchored on the quote missed it.
  //      - `src=`, which SVG2 accepts on `<image>` alongside `href`.
  //      - `file:`, which fetches nothing remote but reads a picture off the
  //        user's disk and bakes it into the exported video.
  const remoteRef =
    /\s(?:xlink:)?(?:href|src)\s*=\s*(?:"\s*(?:(?:https?|file):)?\/\/[^"]*"|'\s*(?:(?:https?|file):)?\/\/[^']*')/gi;
  if (remoteRef.test(output)) removed.push('remote resource reference');
  output = output.replace(remoteRef, '');

  return { markup: output, removed: Array.from(new Set(removed)) };
}

/** True when the markup contains nothing this module would remove. */
export function isSvgClean(source: string): boolean {
  return sanitizeSvg(source).removed.length === 0;
}
