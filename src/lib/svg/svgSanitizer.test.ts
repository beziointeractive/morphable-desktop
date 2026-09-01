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
import { sanitizeSvg, isSvgClean } from './svgSanitizer';

const BENIGN = '<svg viewBox="0 0 10 10"><rect x="1" y="1" width="8" height="8" fill="#f00"/></svg>';

describe('sanitizeSvg — preservation', () => {
  it('leaves benign markup materially intact', () => {
    const { markup, removed } = sanitizeSvg(BENIGN);
    expect(removed).toEqual([]);
    expect(markup).toContain('<rect');
    expect(markup).toContain('fill="#f00"');
  });

  it('preserves path geometry and presentation attributes', () => {
    const source = '<svg><path d="M0 0 L10 10 Z" stroke="#00f" stroke-width="2"/></svg>';
    const { markup } = sanitizeSvg(source);
    expect(markup).toContain('d="M0 0 L10 10 Z"');
    expect(markup).toContain('stroke-width="2"');
  });

  it('preserves embedded data URIs, which carry no fetch', () => {
    const source = '<svg><image href="data:image/png;base64,iVBORw0KGgo="/></svg>';
    expect(sanitizeSvg(source).markup).toContain('data:image/png');
  });

  it('returns empty output for empty or non-string input', () => {
    expect(sanitizeSvg('').markup).toBe('');
    expect(sanitizeSvg(undefined as unknown as string).markup).toBe('');
  });
});

describe('sanitizeSvg — script removal', () => {
  it('removes a script element and its contents', () => {
    const source = '<svg><script>fetch("http://evil.test")</script><rect/></svg>';
    const { markup, removed } = sanitizeSvg(source);
    expect(markup).not.toContain('script');
    expect(markup).not.toContain('fetch');
    expect(markup).toContain('<rect');
    expect(removed).toContain('<script> element');
  });

  it('removes a self-closing script element', () => {
    const { markup } = sanitizeSvg('<svg><script src="x.js"/><rect/></svg>');
    expect(markup).not.toContain('script');
  });

  it('removes a script element regardless of case or spacing', () => {
    const { markup } = sanitizeSvg('<svg>< SCRIPT >alert(1)</ SCRIPT ><rect/></svg>');
    expect(markup.toLowerCase()).not.toContain('alert');
  });

  it('removes foreignObject, which can host arbitrary HTML', () => {
    const source = '<svg><foreignObject><body onload="alert(1)"/></foreignObject></svg>';
    const { markup, removed } = sanitizeSvg(source);
    expect(markup).not.toContain('foreignObject');
    expect(markup).not.toContain('onload');
    expect(removed).toContain('<foreignObject> element');
  });

  it('removes embedded frames and objects', () => {
    const { markup } = sanitizeSvg('<svg><iframe src="x"/><embed src="y"/><object data="z"/></svg>');
    expect(markup).not.toContain('iframe');
    expect(markup).not.toContain('embed');
    expect(markup).not.toContain('object');
  });
});

describe('sanitizeSvg — event handler removal', () => {
  it('removes an inline event handler attribute', () => {
    const source = '<svg><rect onclick="alert(1)" fill="#0f0"/></svg>';
    const { markup, removed } = sanitizeSvg(source);
    expect(markup).not.toContain('onclick');
    expect(markup).toContain('fill="#0f0"');
    expect(removed).toContain('event handler or script attribute');
  });

  it('removes handlers using single quotes', () => {
    const { markup } = sanitizeSvg("<svg><rect onmouseover='steal()'/></svg>");
    expect(markup).not.toContain('onmouseover');
  });

  it('removes an unquoted handler value', () => {
    const { markup } = sanitizeSvg('<svg><rect onload=alert(1) /></svg>');
    expect(markup).not.toContain('onload');
  });

  it('removes a javascript: href', () => {
    const { markup } = sanitizeSvg('<svg><a href="javascript:alert(1)"><rect/></a></svg>');
    expect(markup).not.toContain('javascript:');
  });

  it('removes a javascript: xlink:href', () => {
    const { markup } = sanitizeSvg('<svg><a xlink:href="javascript:alert(1)"/></svg>');
    expect(markup).not.toContain('javascript:');
  });
});

describe('sanitizeSvg — external entity and remote reference removal', () => {
  it('removes a doctype with an internal subset', () => {
    const source = '<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg><rect/></svg>';
    const { markup, removed } = sanitizeSvg(source);
    expect(markup).not.toContain('DOCTYPE');
    expect(markup).not.toContain('ENTITY');
    expect(markup).not.toContain('etc/passwd');
    expect(removed).toContain('doctype declaration');
  });

  it('removes a standalone entity declaration', () => {
    const { markup } = sanitizeSvg('<!ENTITY x SYSTEM "file:///secret"><svg/>');
    expect(markup).not.toContain('ENTITY');
  });

  it('removes a remote resource reference', () => {
    const source = '<svg><image href="https://tracker.test/pixel.png"/></svg>';
    const { markup, removed } = sanitizeSvg(source);
    expect(markup).not.toContain('tracker.test');
    expect(removed).toContain('remote resource reference');
  });

  it('removes a protocol-relative remote reference', () => {
    const { markup } = sanitizeSvg('<svg><image xlink:href="//tracker.test/p.png"/></svg>');
    expect(markup).not.toContain('tracker.test');
  });

  it('removes comments that could conceal markup from a differing parser', () => {
    const { markup } = sanitizeSvg('<svg><!-- <script>alert(1)</script> --><rect/></svg>');
    expect(markup).not.toContain('alert');
  });
});

describe('isSvgClean', () => {
  it('reports benign markup as clean', () => {
    expect(isSvgClean(BENIGN)).toBe(true);
  });

  it('reports markup carrying a handler as unclean', () => {
    expect(isSvgClean('<svg><rect onclick="x()"/></svg>')).toBe(false);
  });
});

describe('references the renderer would fetch', () => {
    const image = (attr: string, value: string) =>
        `<svg xmlns="http://www.w3.org/2000/svg"><image ${attr}="${value}"/></svg>`;

    it('strips a plain remote reference', () => {
        expect(isSvgClean(image('href', 'https://host.example/b.png'))).toBe(false);
    });

    it('strips one hidden behind a leading space', () => {
        // HTML trims whitespace before it parses a URL, so this fetches exactly
        // as the untrimmed form does — and the rule, anchored on the quote,
        // reported the document clean.
        expect(isSvgClean(image('href', ' https://host.example/b.png'))).toBe(false);
    });

    it('strips a protocol-relative reference', () => {
        expect(isSvgClean(image('href', '//host.example/b.png'))).toBe(false);
    });

    it('strips one written as src, which SVG2 also accepts', () => {
        expect(isSvgClean(image('src', 'https://host.example/b.png'))).toBe(false);
    });

    it('strips a file URL, which reads the user disk into the export', () => {
        expect(isSvgClean(image('href', 'file:///C:/Users/x/Pictures/private.png'))).toBe(false);
    });

    it('keeps an embedded raster, which fetches nothing', () => {
        const embedded = image('href', 'data:image/png;base64,iVBORw0KGgo=');

        expect(isSvgClean(embedded)).toBe(true);
    });

    it('keeps an internal reference to another element', () => {
        expect(isSvgClean(image('href', '#gradient-1'))).toBe(true);
    });
});
