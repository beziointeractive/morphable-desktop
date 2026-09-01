/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { describe, it, expect } from 'vitest';
import { applyTextTransform, renderedText } from './textCase';

describe('applyTextTransform', () => {
  it('defaults to capitalising each word', () => {
    expect(applyTextTransform('hello BIG world', undefined)).toBe('Hello Big World');
  });

  it('supports uppercase, lowercase and none', () => {
    expect(applyTextTransform('MiXeD', 'uppercase')).toBe('MIXED');
    expect(applyTextTransform('MiXeD', 'lowercase')).toBe('mixed');
    expect(applyTextTransform('MiXeD', 'none')).toBe('MiXeD');
  });
});

describe('renderedText', () => {
  it('draws the whole string whatever the animation is doing', () => {
    // The renderer used to truncate the string as a typewriter typed, which made
    // the node measure short and re-wrap under its own animation. Units are
    // hidden by opacity now, so the drawn string never changes.
    expect(renderedText({ text: 'hello world' })).toBe('Hello World');
  });

  it('treats missing text as empty', () => {
    expect(renderedText({})).toBe('');
  });
});
