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
import {
  decodeAssetUrl,
  toRelativePath,
  fromRelativePath,
  toPortableSrc,
  fromPortableSrc,
  leaksLocalPath,
  fileNameOf,
  RELATIVE_PREFIX,
  ABSOLUTE_PREFIX,
} from './assetPaths';

describe('decodeAssetUrl', () => {
  it('recovers a Windows path from the asset protocol URL', () => {
    const url = 'https://asset.localhost/C%3A%5CUsers%5Cdamil%5Cclip.mp4';
    expect(decodeAssetUrl(url)).toBe('C:\\Users\\damil\\clip.mp4');
  });

  it('recovers a POSIX path from the asset protocol URL', () => {
    // convertFileSrc encodes the whole path, leading separator included, which
    // is why the root survives the round trip.
    const url = `asset://localhost/${encodeURIComponent('/home/user/clip.mp4')}`;
    expect(decodeAssetUrl(url)).toBe('/home/user/clip.mp4');
  });

  it('returns a bare path unchanged', () => {
    expect(decodeAssetUrl('C:\\media\\logo.png')).toBe('C:\\media\\logo.png');
  });

  it('ignores data and remote URLs', () => {
    expect(decodeAssetUrl('data:image/png;base64,AAAA')).toBeNull();
    expect(decodeAssetUrl('https://example.test/a.png')).toBeNull();
  });

  it('returns null for empty input', () => {
    expect(decodeAssetUrl('')).toBeNull();
  });
});

describe('toRelativePath', () => {
  it('expresses a file in the same directory', () => {
    expect(toRelativePath('C:\\work\\proj', 'C:\\work\\proj\\logo.png')).toBe('logo.png');
  });

  it('expresses a file in a subdirectory', () => {
    expect(toRelativePath('C:\\work\\proj', 'C:\\work\\proj\\assets\\logo.png'))
      .toBe('assets/logo.png');
  });

  it('expresses a file in a sibling directory using ascent', () => {
    expect(toRelativePath('C:\\work\\proj', 'C:\\work\\shared\\logo.png'))
      .toBe('../shared/logo.png');
  });

  it('treats Windows paths case-insensitively', () => {
    expect(toRelativePath('C:\\Work\\Proj', 'c:\\work\\proj\\logo.png')).toBe('logo.png');
  });

  it('treats POSIX paths case-sensitively', () => {
    expect(toRelativePath('/home/user/proj', '/home/User/proj/logo.png'))
      .not.toBe('logo.png');
  });

  it('returns null across Windows volumes', () => {
    expect(toRelativePath('C:\\work\\proj', 'D:\\media\\logo.png')).toBeNull();
  });

  it('expresses a file under a UNC network share', () => {
    expect(toRelativePath('\\\\server\\share\\proj', '\\\\server\\share\\proj\\logo.png'))
      .toBe('logo.png');
  });

  it('handles POSIX paths', () => {
    expect(toRelativePath('/home/user/proj', '/home/user/proj/art/logo.svg'))
      .toBe('art/logo.svg');
  });

  it('normalises mixed separators', () => {
    expect(toRelativePath('C:/work/proj', 'C:\\work\\proj\\logo.png')).toBe('logo.png');
  });
});

describe('fromRelativePath', () => {
  it('resolves a descent against a Windows base', () => {
    expect(fromRelativePath('C:\\work\\proj', 'assets/logo.png'))
      .toBe('C:\\work\\proj\\assets\\logo.png');
  });

  it('resolves an ascent against a Windows base', () => {
    expect(fromRelativePath('C:\\work\\proj', '../shared/logo.png'))
      .toBe('C:\\work\\shared\\logo.png');
  });

  it('resolves against a POSIX base', () => {
    expect(fromRelativePath('/home/user/proj', 'art/logo.svg'))
      .toBe('/home/user/proj/art/logo.svg');
  });

  it('ignores a current-directory segment', () => {
    expect(fromRelativePath('/home/user/proj', './logo.png'))
      .toBe('/home/user/proj/logo.png');
  });

  it('rebuilds a UNC path with its network prefix intact', () => {
    // Rebuilt as a POSIX path this would become /server/share/proj/logo.png,
    // which resolves nowhere.
    expect(fromRelativePath('\\\\server\\share\\proj', 'logo.png'))
      .toBe('\\\\server\\share\\proj\\logo.png');
  });

  it('round-trips a UNC path', () => {
    const base = '\\\\server\\share\\proj';
    const target = '\\\\server\\share\\proj\\assets\\logo.png';
    const relative = toRelativePath(base, target)!;
    expect(fromRelativePath(base, relative).toLowerCase()).toBe(target.toLowerCase());
  });

  it('round-trips with toRelativePath', () => {
    const base = 'C:\\work\\proj';
    const target = 'C:\\work\\proj\\assets\\deep\\logo.png';
    const relative = toRelativePath(base, target)!;
    expect(fromRelativePath(base, relative).toLowerCase()).toBe(target.toLowerCase());
  });
});

describe('toPortableSrc', () => {
  const projectDir = 'C:\\work\\proj';

  it('stores an in-tree asset relative to the project', () => {
    const url = 'https://asset.localhost/C%3A%5Cwork%5Cproj%5Cassets%5Clogo.png';
    expect(toPortableSrc(url, projectDir)).toBe(`${RELATIVE_PREFIX}assets/logo.png`);
  });

  it('does not leak the user name for an in-tree asset', () => {
    const url = 'https://asset.localhost/C%3A%5Cwork%5Cproj%5Clogo.png';
    const stored = toPortableSrc(url, projectDir);
    expect(stored).not.toContain('work');
    expect(stored).not.toContain('C:');
  });

  it('falls back to absolute for an asset outside the project tree', () => {
    const url = 'https://asset.localhost/D%3A%5Cmedia%5Cstock.mp4';
    expect(toPortableSrc(url, projectDir)).toBe(`${ABSOLUTE_PREFIX}D:\\media\\stock.mp4`);
  });

  it('falls back to absolute when the asset would ascend out of the tree', () => {
    const url = 'https://asset.localhost/C%3A%5Cwork%5Cother%5Cstock.mp4';
    expect(toPortableSrc(url, projectDir)).toContain(ABSOLUTE_PREFIX);
  });

  it('falls back to absolute for an unsaved project', () => {
    const url = 'https://asset.localhost/C%3A%5Cwork%5Cproj%5Clogo.png';
    expect(toPortableSrc(url, null)).toBe(`${ABSOLUTE_PREFIX}C:\\work\\proj\\logo.png`);
  });

  it('leaves a data URI untouched', () => {
    expect(toPortableSrc('data:image/png;base64,AAAA', projectDir))
      .toBe('data:image/png;base64,AAAA');
  });
});

describe('fromPortableSrc', () => {
  const projectDir = 'C:\\work\\proj';

  it('resolves a relative reference against the project directory', () => {
    expect(fromPortableSrc(`${RELATIVE_PREFIX}assets/logo.png`, projectDir))
      .toBe('C:\\work\\proj\\assets\\logo.png');
  });

  it('returns an absolute reference unchanged', () => {
    expect(fromPortableSrc(`${ABSOLUTE_PREFIX}D:\\media\\stock.mp4`, projectDir))
      .toBe('D:\\media\\stock.mp4');
  });

  it('decodes a legacy asset URL, so older projects still open', () => {
    const legacy = 'https://asset.localhost/C%3A%5Cold%5Cclip.mp4';
    expect(fromPortableSrc(legacy, projectDir)).toBe('C:\\old\\clip.mp4');
  });

  it('cannot resolve a relative reference without a project directory', () => {
    expect(fromPortableSrc(`${RELATIVE_PREFIX}assets/logo.png`, null)).toBeNull();
  });

  it('round-trips an in-tree asset', () => {
    const original = 'C:\\work\\proj\\assets\\logo.png';
    const url = `https://asset.localhost/${encodeURIComponent(original)}`;
    const stored = toPortableSrc(url, projectDir);
    expect(fromPortableSrc(stored, projectDir)!.toLowerCase()).toBe(original.toLowerCase());
  });

  it('survives the project being moved to another directory', () => {
    const url = 'https://asset.localhost/C%3A%5Cwork%5Cproj%5Cassets%5Clogo.png';
    const stored = toPortableSrc(url, 'C:\\work\\proj');
    // The whole folder is later moved elsewhere, assets included.
    expect(fromPortableSrc(stored, 'D:\\archive\\proj'))
      .toBe('D:\\archive\\proj\\assets\\logo.png');
  });
});

describe('leaksLocalPath', () => {
  it('reports a relative reference as carrying no local information', () => {
    expect(leaksLocalPath(`${RELATIVE_PREFIX}assets/logo.png`)).toBe(false);
  });

  it('reports an absolute reference as carrying local information', () => {
    expect(leaksLocalPath(`${ABSOLUTE_PREFIX}C:\\Users\\name\\logo.png`)).toBe(true);
  });

  it('reports a legacy asset URL as carrying local information', () => {
    expect(leaksLocalPath('https://asset.localhost/C%3A%5CUsers%5Cname%5Clogo.png')).toBe(true);
  });

  it('reports a data URI as carrying none', () => {
    expect(leaksLocalPath('data:image/png;base64,AAAA')).toBe(false);
  });
});

describe('fileNameOf', () => {
  it('recovers the file name from an asset URL', () => {
    // What the UI actually holds: percent-encoded, scheme-prefixed, and no use
    // at all in a message telling someone which of their clips failed.
    expect(fileNameOf('https://asset.localhost/C%3A%5Cclips%5Ctheme%20song.mp3'))
      .toBe('theme song.mp3');
    expect(fileNameOf('asset://localhost/home/dave/clips/intro.wav')).toBe('intro.wav');
  });

  it('takes the last segment of a plain path either way round', () => {
    expect(fileNameOf('C:\\media\\loop.wav')).toBe('loop.wav');
    expect(fileNameOf('/media/loop.wav')).toBe('loop.wav');
    expect(fileNameOf('loop.wav')).toBe('loop.wav');
  });

  it('never returns a wall of base64 for a data URI', () => {
    // `decodeAssetUrl` returns null for a data URI, so the fallback splits the
    // raw source — and base64's alphabet contains the separator, so the last
    // segment of a real one is as long as the payload. The cap is the point.
    const dataUri = `data:audio/wav;base64,${'A'.repeat(5_000)}`;

    expect(fileNameOf(dataUri).length).toBeLessThan(60);
    expect(fileNameOf('')).toBe('');
  });
});

describe('fromPortableSrc — a reference the document chose', () => {
    const projectDir = '/home/user/projects/demo';

    it('resolves a reference inside the project', () => {
        expect(fromPortableSrc('asset-rel:media/logo.png', projectDir))
            .toBe('/home/user/projects/demo/media/logo.png');
    });

    it('refuses a reference that climbs out of the project', () => {
        // `toPortableSrc` will not write one, so a document carrying it was not
        // written by this application. Resolving it anyway produced a path with
        // no relationship to the project at all.
        expect(fromPortableSrc('asset-rel:../../../../../../etc/passwd', projectDir)).toBeNull();
    });

    it('refuses an ascent that does not begin the reference', () => {
        expect(fromPortableSrc('asset-rel:media/../../../secrets', projectDir)).toBeNull();
    });

    it('allows an ascent that stays inside the project', () => {
        expect(fromPortableSrc('asset-rel:media/../art/logo.png', projectDir))
            .toBe('/home/user/projects/demo/art/logo.png');
    });

    it('still reads an absolute reference unchanged', () => {
        // The writer falls back to this form precisely for assets outside the
        // project, so refusing it here would break every such document.
        expect(fromPortableSrc('asset-abs:/mnt/library/logo.png', projectDir))
            .toBe('/mnt/library/logo.png');
    });
});

describe('a file whose name begins with dots', () => {
    // `..notes.png` is an ordinary file name and it sits inside the project.
    // Reading the leading dots as an ascent cost twice: the writer fell back to
    // an absolute path and put the user's home directory into a document meant
    // for sharing, and the reader then refused to resolve a file lying right
    // beside the project it belongs to.
    const dir = '/home/user/projects/demo';
    const beside = `${dir}/..notes.png`;

    it('is recorded relative to the project, not absolutely', () => {
        expect(toPortableSrc(beside, dir)).toBe(`${RELATIVE_PREFIX}..notes.png`);
    });

    it('resolves back to the file it names', () => {
        expect(fromPortableSrc(`${RELATIVE_PREFIX}..notes.png`, dir)).toBe(beside);
    });

    it('still refuses a reference that really does climb out', () => {
        expect(fromPortableSrc(`${RELATIVE_PREFIX}../outside.png`, dir)).toBeNull();
        expect(fromPortableSrc(`${RELATIVE_PREFIX}..`, dir)).toBeNull();
    });
});
