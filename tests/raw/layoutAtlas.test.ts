import { describe, expect, it } from 'vitest';
import {
    atlasPageRoom,
    fitAtlasPage,
    layoutAtlas,
    type AtlasRegionSize,
} from '../../src/raw/atlas.js';

const region = (name: string, width: number, height: number): AtlasRegionSize => ({
    name,
    width,
    height,
    originalWidth: width,
    originalHeight: height,
    trimLeft: 0,
    trimTop: 0,
    trimmed: false,
});

const editorOptions = { maximumTextureSize: 2048, padding: 8 };
const pageNames = (pages: ReturnType<typeof layoutAtlas>) =>
    pages.map((page) => page.rects.map((rect) => rect.name));

describe('layoutAtlas', () => {
    it('gives a region within the page but not within its padding a page of its own', () => {
        const pages = layoutAtlas(
            [region('fg_reel', 2048, 2043), region('cog', 200, 200)],
            editorOptions,
        );

        expect(pageNames(pages)).toEqual([['cog'], ['fg_reel']]);
        expect(pages[1].rects[0]).toMatchObject({ x: 0, y: 0, rot: false });
    });

    it('gives a region larger than the page a page of its own', () => {
        const pages = layoutAtlas(
            [region('bg', 3000, 3000), region('cog', 200, 200)],
            editorOptions,
        );

        expect(pageNames(pages)).toEqual([['cog'], ['bg']]);
    });

    it('still packs the largest region that fits inside the padding', () => {
        const room = atlasPageRoom(editorOptions);
        const pages = layoutAtlas([region('fill', room, room)], editorOptions);

        expect(room).toBe(2032);
        expect(pageNames(pages)).toEqual([['fill']]);
        expect(pages[0].rects[0]).toMatchObject({ x: 8, y: 8 });
    });

    it('loses no region however many are too large', () => {
        const regions = [
            region('a', 2048, 10),
            region('b', 10, 2041),
            region('c', 4000, 4000),
            region('d', 100, 100),
        ];

        expect(pageNames(layoutAtlas(regions, editorOptions)).flat().sort()).toEqual([
            'a',
            'b',
            'c',
            'd',
        ]);
    });

    it.each([
        { maximumTextureSize: 2048, padding: 2 },
        { maximumTextureSize: 2048, padding: 8 },
        { maximumTextureSize: 2047, padding: 2 },
        { maximumTextureSize: 2047, padding: 8 },
        { maximumTextureSize: 2049, padding: 3 },
    ])(
        'with evenSize, makes every page even and never larger than $maximumTextureSize ($padding px padding)',
        (packing) => {
            const options = { allowRotation: true, evenSize: true, ...packing };
            const limit = packing.maximumTextureSize;
            let seed = 7;
            const next = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
            // Odd sizes, and regions as large as a page can hold, so pages reach the limit.
            const room = atlasPageRoom(options);
            const regions = [
                ...Array.from({ length: 400 }, (_, i) =>
                    region(
                        `r${String(i).padStart(3, '0')}`,
                        21 + 2 * Math.floor(next() * 150),
                        21 + 2 * Math.floor(next() * 150),
                    ),
                ),
                region('wide', room, 33),
                region('tall', 35, room),
                region('huge', limit + 1, limit + 2),
            ];
            const pages = layoutAtlas(regions, options);

            expect(room % 2).toBe(0);
            expect(pageNames(pages).flat()).toHaveLength(regions.length);
            expect(pageNames(pages).at(-1)).toEqual(['huge']);

            for (const page of pages) {
                const plain = fitAtlasPage(page.rects, false, packing.padding);
                const { width, height } = fitAtlasPage(page.rects, false, packing.padding, true);

                expect(width % 2).toBe(0);
                expect(height % 2).toBe(0);
                expect(width - plain.width).toBe(plain.width % 2);
                expect(height - plain.height).toBe(plain.height % 2);

                if (page.rects[0].name === 'huge') continue;
                expect(width).toBeLessThanOrEqual(limit);
                expect(height).toBeLessThanOrEqual(limit);
            }
        },
    );

    it('lowers an odd limit to even only with evenSize', () => {
        expect(atlasPageRoom({ maximumTextureSize: 2047, padding: 2 })).toBe(2043);
        expect(atlasPageRoom({ maximumTextureSize: 2047, padding: 2, evenSize: true })).toBe(2042);
        expect(atlasPageRoom({ maximumTextureSize: 2048, padding: 2, evenSize: true })).toBe(2044);

        const fill = [region('fill', 2043, 2043)];

        expect(pageNames(layoutAtlas(fill, { maximumTextureSize: 2047, padding: 2 }))).toEqual([
            ['fill'],
        ]);
        // Too large for an even page within 2047: a page of its own, reported as oversized.
        const pages = layoutAtlas(fill, { maximumTextureSize: 2047, padding: 2, evenSize: true });

        expect(pages).toHaveLength(1);
        expect(pages[0].rects[0]).toMatchObject({ x: 0, y: 0 });
    });

    it('keeps powerOfTwo pages as they are, and rounds a side of 1', () => {
        const rects = layoutAtlas([region('a', 61, 13)], { padding: 2 })[0].rects;

        expect(fitAtlasPage(rects, true, 2, true)).toEqual(fitAtlasPage(rects, true, 2));
        expect(fitAtlasPage(rects, true, 2)).toEqual({ width: 128, height: 32 });

        const dot = [{ ...region('dot', 1, 1), x: 0, y: 0, rot: false }];

        expect(fitAtlasPage(dot, true, 0)).toEqual({ width: 1, height: 1 });
        expect(fitAtlasPage(dot, true, 0, true)).toEqual({ width: 2, height: 2 });
    });

    it.each([
        { padding: 2, allowRotation: false },
        { padding: 8, allowRotation: false },
        { padding: 2, allowRotation: true },
        { padding: 8, allowRotation: true },
    ])(
        'never makes a page larger than maximumTextureSize ($padding px padding, rotation $allowRotation)',
        (packing) => {
            const options = { maximumTextureSize: 2048, allowTrim: true, ...packing };
            // Uneven regions enough to fill several pages out to their edges, where a page used
            // to come out up to the padding past the limit.
            let seed = 1;
            const next = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
            const regions = Array.from({ length: 400 }, (_, i) =>
                region(
                    `r${String(i).padStart(3, '0')}`,
                    20 + Math.floor(next() * 300),
                    20 + Math.floor(next() * 300),
                ),
            );
            const pages = layoutAtlas(regions, options);

            expect(pages.length).toBeGreaterThan(2);
            expect(pageNames(pages).flat()).toHaveLength(regions.length);

            for (const page of pages) {
                const { width, height } = fitAtlasPage(page.rects, false, packing.padding);

                expect(width).toBeLessThanOrEqual(2048);
                expect(height).toBeLessThanOrEqual(2048);
            }
        },
    );
});
