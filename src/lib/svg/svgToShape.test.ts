/*
 * Morphable — Community Edition
 * Copyright (C) 2026 Bezio Interactive
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 */
// @vitest-environment jsdom
//
// The importer parses with DOMParser, so this file is the one that needs a
// document. Everything else in the suite stays on the node environment.
import { describe, it, expect } from 'vitest';
import { svgToShapeObjects, pathDataToShapeObject, SvgConversionError } from './svgToShape';
import type { ShapePath } from '@/engine/Types';

const svg = (body: string, attrs = 'viewBox="0 0 100 100"') =>
    `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${body}</svg>`;

/** Absolute coordinates of a path's anchors, undoing the centring. */
function anchors(path: ShapePath, cx: number, cy: number) {
    return path.pathPoints.map(p => ({ x: p.x + cx, y: p.y + cy }));
}

describe('svgToShapeObjects — document handling', () => {
    it('rejects markup that is not an SVG document', () => {
        expect(() => svgToShapeObjects('<div>hello</div>')).toThrow(SvgConversionError);
    });

    it('rejects empty source', () => {
        expect(() => svgToShapeObjects('   ')).toThrow(SvgConversionError);
    });

    it('returns nothing for a document with no drawable elements', () => {
        expect(svgToShapeObjects(svg('<defs><rect width="10" height="10"/></defs>'))).toEqual([]);
    });

    it('skips definitions, metadata and script tags', () => {
        const drafts = svgToShapeObjects(svg(
            '<title>t</title><style>x{}</style><script>alert(1)</script><rect width="10" height="10"/>'
        ));
        expect(drafts).toHaveLength(1);
    });

    it('skips elements hidden by display or visibility', () => {
        const drafts = svgToShapeObjects(svg(
            '<rect width="10" height="10" display="none"/><rect width="20" height="20"/>'
        ));
        expect(drafts).toHaveLength(1);
    });
});

describe('svgToShapeObjects — geometry', () => {
    it('turns a rect into four anchors at its corners', () => {
        const [draft] = svgToShapeObjects(svg('<rect x="10" y="20" width="30" height="40"/>'));
        const path = draft.props.paths![0];
        expect(path.closed).toBe(true);
        expect(anchors(path, draft.props.x!, draft.props.y!)).toEqual([
            { x: 10, y: 20 }, { x: 40, y: 20 }, { x: 40, y: 60 }, { x: 10, y: 60 },
        ]);
    });

    it('anchors the object on the geometry centre, as drawn shapes are', () => {
        const [draft] = svgToShapeObjects(svg('<rect x="10" y="20" width="30" height="40"/>'));
        expect(draft.props.x).toBeCloseTo(25, 5);
        expect(draft.props.y).toBeCloseTo(40, 5);
    });

    it('flattens a circle into four bezier quadrants', () => {
        const [draft] = svgToShapeObjects(svg('<circle cx="50" cy="50" r="25"/>'));
        const path = draft.props.paths![0];
        expect(path.pathPoints).toHaveLength(4);
        expect(path.pathPoints.every(p => p.cp1 && p.cp2)).toBe(true);
        expect(draft.props.x).toBeCloseTo(50, 1);
        expect(draft.props.y).toBeCloseTo(50, 1);
    });

    it('leaves a polyline open and closes a polygon', () => {
        const [line] = svgToShapeObjects(svg('<polyline points="0,0 10,0 10,10"/>'));
        const [poly] = svgToShapeObjects(svg('<polygon points="0,0 10,0 10,10"/>'));
        expect(line.props.paths![0].closed).toBe(false);
        expect(poly.props.paths![0].closed).toBe(true);
    });

    it('applies a transform on the element', () => {
        const [draft] = svgToShapeObjects(svg('<rect width="10" height="10" transform="translate(5 7)"/>'));
        const path = draft.props.paths![0];
        expect(anchors(path, draft.props.x!, draft.props.y!)[0]).toEqual({ x: 5, y: 7 });
    });

    it('accumulates transforms down through groups', () => {
        const [draft] = svgToShapeObjects(svg(
            '<g transform="translate(10 0)"><g transform="translate(0 20)"><rect width="4" height="4"/></g></g>'
        ));
        const path = draft.props.paths![0];
        expect(anchors(path, draft.props.x!, draft.props.y!)[0]).toEqual({ x: 10, y: 20 });
    });

    it('scales the viewBox onto a requested width, keeping the aspect ratio', () => {
        const [draft] = svgToShapeObjects(
            svg('<rect width="100" height="100"/>', 'viewBox="0 0 100 50"'),
            { width: 200 },
        );
        const path = draft.props.paths![0];
        const pts = anchors(path, draft.props.x!, draft.props.y!);
        // 100 user units across a 100-wide viewBox rendered 200 wide is 200 units.
        expect(pts[1].x - pts[0].x).toBeCloseTo(200, 5);
        // The viewBox is half as tall, so the same output width doubles it too.
        expect(pts[3].y - pts[0].y).toBeCloseTo(200, 5);
    });

    it('strips the viewBox origin offset', () => {
        const [draft] = svgToShapeObjects(
            svg('<rect x="30" y="40" width="10" height="10"/>', 'viewBox="30 40 100 100"'),
        );
        const path = draft.props.paths![0];
        expect(anchors(path, draft.props.x!, draft.props.y!)[0]).toEqual({ x: 0, y: 0 });
    });
});

describe('svgToShapeObjects — paint', () => {
    it('reads fill and stroke from attributes', () => {
        const [draft] = svgToShapeObjects(svg(
            '<rect width="10" height="10" fill="#ff0000" stroke="#00ff00" stroke-width="3"/>'
        ));
        expect(draft.props.colorEnabled).toBe(true);
        expect(draft.props.color).toBe('#ff0000');
        expect(draft.props.stroke).toBe(true);
        expect(draft.props.strokeColor).toBe('#00ff00');
        expect(draft.props.strokeWidth).toBe(3);
    });

    it('prefers an inline style over the presentation attribute', () => {
        const [draft] = svgToShapeObjects(svg(
            '<rect width="10" height="10" fill="#ff0000" style="fill:#0000ff"/>'
        ));
        expect(draft.props.color).toBe('#0000ff');
    });

    it('inherits paint from an ancestor group', () => {
        const [draft] = svgToShapeObjects(svg('<g fill="#abcdef"><rect width="10" height="10"/></g>'));
        expect(draft.props.color).toBe('#abcdef');
    });

    it('turns the fill off for fill="none" rather than painting black', () => {
        const [draft] = svgToShapeObjects(svg('<rect width="10" height="10" fill="none" stroke="#000"/>'));
        expect(draft.props.colorEnabled).toBe(false);
        expect(draft.props.stroke).toBe(true);
    });

    it('substitutes the fallback for a paint server it cannot resolve', () => {
        const [draft] = svgToShapeObjects(
            svg('<rect width="10" height="10" fill="url(#grad)"/>'),
            { fallbackFill: '#123456' },
        );
        expect(draft.props.color).toBe('#123456');
    });

    it('scales the stroke width by the transform it inherits', () => {
        const [draft] = svgToShapeObjects(svg(
            '<g transform="scale(2)"><rect width="10" height="10" stroke="#000" stroke-width="1.5"/></g>'
        ));
        expect(draft.props.strokeWidth).toBe(3);
    });
});

describe('svgToShapeObjects — element grouping', () => {
    it('yields one object per element in document order', () => {
        const drafts = svgToShapeObjects(svg(
            '<rect id="a" width="10" height="10"/><rect id="b" width="10" height="10"/>'
        ));
        expect(drafts.map(d => d.props.name)).toEqual(['a', 'b']);
    });

    it('collapses everything into one object with merge', () => {
        const drafts = svgToShapeObjects(
            svg('<rect width="10" height="10"/><rect x="20" width="10" height="10"/>'),
            { merge: true },
        );
        expect(drafts).toHaveLength(1);
        expect(drafts[0].props.paths).toHaveLength(2);
        expect(drafts[0].props.paths!.map(p => p.id)).toEqual(['path_0', 'path_1']);
    });

    it('keeps the legacy single-path mirror pointing at the first sub-path', () => {
        const [draft] = svgToShapeObjects(svg('<rect width="10" height="10"/>'));
        expect(draft.props.pathPoints).toEqual(draft.props.paths![0].pathPoints);
    });
});

describe('svgToShapeObjects — import limits', () => {
    it('refuses markup nested deeper than the walk will follow', () => {
        const depth = 80;
        const body = '<g>'.repeat(depth) + '<rect width="1" height="1"/>' + '</g>'.repeat(depth);
        expect(() => svgToShapeObjects(svg(body))).toThrow(/nests deeper/);
    });

    it('refuses a document with more drawable elements than the budget allows', () => {
        const body = '<rect width="1" height="1"/>'.repeat(2001);
        expect(() => svgToShapeObjects(svg(body))).toThrow(/drawable elements/);
        // The budget is spent before it is refused — that is what a budget on
        // *output* means — so this converts two thousand elements to find out
        // that the two thousand and first is one too many. Under jsdom that
        // takes around six seconds, which sat just past vitest's five-second
        // default and made this the one test in the suite that failed whenever
        // the machine was busy. The number is stated rather than inherited: it
        // is a bound on how slowly a DOM shim may do real work, not a claim
        // about the importer, which does the same walk in a fraction of the
        // time in the webview it actually runs in.
    }, 30_000);

    it('refuses source larger than the parser should be handed', () => {
        // The byte cap is the only one of the three that applies before
        // DOMParser runs, so it is what bounds the parse itself.
        const padding = '<!--' + 'x'.repeat(6 * 1024 * 1024) + '-->';
        expect(() => svgToShapeObjects(svg(padding))).toThrow(/larger than/);
    });

    it('accepts a document that sits inside both limits', () => {
        const body = '<g><g><g>' + '<rect width="1" height="1"/>'.repeat(50) + '</g></g></g>';
        expect(svgToShapeObjects(svg(body))).toHaveLength(50);
    });
});

describe('pathDataToShapeObject', () => {
    it('converts a bare path string without an svg wrapper', () => {
        const draft = pathDataToShapeObject('M 0 0 L 10 0 L 10 10 Z');
        expect(draft).not.toBeNull();
        expect(draft!.props.paths![0].closed).toBe(true);
        expect(draft!.props.paths![0].pathPoints).toHaveLength(3);
    });

    it('returns null for path data that draws nothing', () => {
        expect(pathDataToShapeObject('')).toBeNull();
    });
});

describe('malformed transform arguments', () => {
    it('skips a transform it cannot read rather than reindexing it', () => {
        // B-71: unreadable arguments were filtered out, which shifted the rest
        // along — `translate(10, abc)` became `translate(10, 0)`, silently
        // moving the artwork somewhere the file never asked for.
        const bad = svgToShapeObjects(
            svg('<path d="M 0 0 L 10 0" transform="translate(10, abc)"/>'),
            { merge: true },
        );
        const good = svgToShapeObjects(
            svg('<path d="M 0 0 L 10 0"/>'),
            { merge: true },
        );

        expect(bad[0].props.x).toBe(good[0].props.x);
        expect(bad[0].props.y).toBe(good[0].props.y);
    });

    it('still applies a transform whose arguments are all readable', () => {
        const moved = svgToShapeObjects(
            svg('<path d="M 0 0 L 10 0" transform="translate(10, 5)"/>'),
            { merge: true },
        );
        const still = svgToShapeObjects(
            svg('<path d="M 0 0 L 10 0"/>'),
            { merge: true },
        );

        expect(moved[0].props.x).not.toBe(still[0].props.x);
    });
});

describe('preserveAspectRatio', () => {
    const square = '<rect x="0" y="0" width="100" height="100"/>';

    /** The width and height the drawn anchors actually span. */
    const drawnSize = (shape: { props: { paths?: ShapePath[] } }) => {
        const points = (shape.props.paths ?? []).flatMap(path => path.pathPoints);
        const xs = points.map(point => point.x);
        const ys = points.map(point => point.y);
        return {
            width: Math.max(...xs) - Math.min(...xs),
            height: Math.max(...ys) - Math.min(...ys),
        };
    };

    it('letterboxes rather than stretching when both dimensions are given', () => {
        // B-72: independent x and y scales distorted a viewBox whose aspect did
        // not match the requested box. A browser scales uniformly and centres.
        const [shape] = svgToShapeObjects(svg(square), { width: 400, height: 200, merge: true });

        const size = drawnSize(shape);
        expect(size.width).toBeCloseTo(200, 5);
        expect(size.height).toBeCloseTo(200, 5);
    });

    it('stretches when the file explicitly asks for none', () => {
        const [shape] = svgToShapeObjects(
            svg(square, 'viewBox="0 0 100 100" preserveAspectRatio="none"'),
            { width: 400, height: 200, merge: true },
        );

        const size = drawnSize(shape);
        expect(size.width).toBeCloseTo(400, 5);
        expect(size.height).toBeCloseTo(200, 5);
    });
});
