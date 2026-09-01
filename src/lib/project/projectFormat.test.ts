/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  ProjectContainerError,
  encodeProjectFile,
  decodeProjectFile,
  containerForm,
} from './projectFormat';

const SCENE = JSON.stringify({
  scene: {
    objects: { a1: { id: 'a1', type: 'box', props: { x: 0, y: 0 }, layer: 0 } },
    layers: [0],
    animations: [],
    paths: {},
  },
  settings: { fps: 30 },
});

describe('encodeProjectFile', () => {
  it('produces a container rather than bare JSON', async () => {
    const encoded = await encodeProjectFile(SCENE);
    expect(encoded.startsWith('MRPK')).toBe(true);
  });

  it('does not leave the document readable as text', async () => {
    const encoded = await encodeProjectFile(SCENE);
    expect(encoded).not.toContain('"objects"');
    expect(encoded).not.toContain('layers');
  });

  it('reports which form was used', async () => {
    const encoded = await encodeProjectFile(SCENE);
    expect(['compressed', 'encoded']).toContain(containerForm(encoded));
  });
});

describe('decodeProjectFile', () => {
  it('round-trips a document exactly', async () => {
    const decoded = await decodeProjectFile(await encodeProjectFile(SCENE));
    expect(decoded).toBe(SCENE);
  });

  it('round-trips a document containing embedded markup', async () => {
    const withSvg = JSON.stringify({
      scene: { objects: { s1: { props: { svgSource: '<svg><rect fill="#f00"/></svg>' } } } },
    });
    expect(await decodeProjectFile(await encodeProjectFile(withSvg))).toBe(withSvg);
  });

  it('round-trips a large document without stack overflow', async () => {
    // Exercises the chunked binary conversion; a single spread would fail here.
    const large = JSON.stringify({ blob: 'x'.repeat(500_000) });
    expect(await decodeProjectFile(await encodeProjectFile(large))).toBe(large);
  });

  it('round-trips non-ASCII content', async () => {
    const unicode = JSON.stringify({ text: 'Iwọ · 日本語 · émoji 🎬' });
    expect(await decodeProjectFile(await encodeProjectFile(unicode))).toBe(unicode);
  });

  it('reads a bare JSON document written by an earlier release', async () => {
    expect(await decodeProjectFile(SCENE)).toBe(SCENE);
  });

  it('reads the uncompressed container form', async () => {
    const plain = 'MRPK0:' + btoa('{"scene":{}}');
    expect(await decodeProjectFile(plain)).toBe('{"scene":{}}');
  });

  it('tolerates leading whitespace', async () => {
    const encoded = await encodeProjectFile(SCENE);
    expect(await decodeProjectFile('\n  ' + encoded)).toBe(SCENE);
  });
});

describe('containerForm', () => {
  it('identifies a legacy JSON document', () => {
    expect(containerForm('{"scene":{}}')).toBe('legacy-json');
  });

  it('identifies the uncompressed form', () => {
    expect(containerForm('MRPK0:abc')).toBe('encoded');
  });

  it('identifies the compressed form', () => {
    expect(containerForm('MRPK1:abc')).toBe('compressed');
  });
});

describe('a platform that cannot decompress', () => {
    // `hasCompressionStreams` reads the bare global through `typeof`, so
    // removing it is enough to be that platform.
    const withoutCompression = async (run: () => Promise<void>) => {
        vi.stubGlobal('DecompressionStream', undefined);
        try { await run(); } finally { vi.unstubAllGlobals(); }
    };

    it('says the platform cannot read it, not that the file is damaged', async () => {
        await withoutCompression(async () => {
            await expect(decodeProjectFile('MRPK1:eJwrSS0uAQAEXQGr'))
                .rejects.toThrow(/cannot decompress/);
        });
    });

    it('says so even when the payload is damaged too', async () => {
        // The payload was decoded before the platform was asked, so a corrupt
        // file on such a platform reported "damaged" — true, and not the reason
        // it will not open. The user goes looking for a backup that will not
        // open either, and only finds that out on the second attempt.
        await withoutCompression(async () => {
            await expect(decodeProjectFile('MRPK1:not~valid~base64'))
                .rejects.toThrow(/cannot decompress/);
        });
    });
});

describe('container size behaviour', () => {
  it('compresses a repetitive document below its source size', async () => {
    // Embedded SVG is the case that motivated the container: highly repetitive
    // markup that dominates the file.
    const repetitive = JSON.stringify({
      svgSource: '<path d="M0 0 L10 10 Z" fill="#ff0000"/>'.repeat(400),
    });
    const encoded = await encodeProjectFile(repetitive);
    if (containerForm(encoded) === 'compressed') {
      expect(encoded.length).toBeLessThan(repetitive.length);
    }
  });
});

describe('decodeProjectFile — containers from a later release', () => {
  it('throws an error the load path can tell apart from a damaged file', async () => {
    // The load path shows this message instead of its generic "damaged" one,
    // and it can only tell the two apart by the type.
    await expect(decodeProjectFile('MRPK2:abcdef')).rejects.toBeInstanceOf(ProjectContainerError);
  });

  it('names a newer container rather than calling the file damaged', async () => {
    // Without its own branch this falls through to the legacy path, `JSON.parse`
    // meets the header, and the user is told their project is corrupt — the
    // wrong diagnosis for a file that is perfectly well formed.
    await expect(decodeProjectFile('MRPK2:abcdef')).rejects.toThrow(/newer container/i);
  });

  it('still reads a bare JSON document that merely starts with a brace', async () => {
    expect(await decodeProjectFile('{"scene":{}}')).toBe('{"scene":{}}');
  });
});
