import { AtlasAttachmentLoader, SkeletonJson, TextureAtlas } from '@esotericsoftware/spine-pixi-v8';
import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    findRawSpines,
    layoutRawAtlas,
    loadRawSpine,
    matchRegions,
    packRawAtlas,
    rawTrimKey,
    releaseRawAtlas,
    renderRawAtlas,
    type ImageBackend,
    type ImageBox,
    type RawFile,
    type RegionMatch,
    type TrimCache,
} from '../../src/raw/index.js';
import { nodeBackend } from '../../src/raw/node.js';
import { fakeCanvasGlobals, fixtureFiles, pngPixels, readJson } from './helpers.js';

const FOLDERS = ['flat', 'sequence', 'oversized', 'siblings', 'ignored'];

async function matchesOf(folder: string, name: string): Promise<RegionMatch[]> {
    const files = fixtureFiles(folder);
    const unit = findRawSpines(files).find((found) => found.name === name)!;

    return matchRegions(unit, await readJson(unit.skeleton), files).matches;
}

/** Every unit of every fixture, loaded with `backend`: atlas text by `folder/unit`. */
async function loadAll<Page>(
    backend: Parameters<typeof loadRawSpine<unknown, Page>>[2],
    options: Parameters<typeof loadRawSpine>[3] = {},
) {
    const out: Record<
        string,
        { text: string; pages: Page[]; sizes: { width: number; height: number }[] }
    > = {};

    for (const folder of FOLDERS) {
        const files = fixtureFiles(folder);

        for (const unit of findRawSpines(files)) {
            const { atlas } = await loadRawSpine(unit, files, backend, options);

            out[`${folder}/${unit.skeleton.path}`] = {
                text: atlas.text,
                pages: atlas.pages.map((page) => page.page),
                sizes: atlas.pages.map(({ width, height }) => ({ width, height })),
            };
        }
    }

    return out;
}

/** The region blocks of a modern atlas, by name. */
function regionsOf(text: string): Record<string, string[]> {
    const blocks: Record<string, string[]> = {};
    let current: string[] | undefined;

    for (const line of text.split('\n')) {
        if (!line || line.includes(':')) {
            current?.push(line);
            continue;
        }

        if (line.endsWith('.png')) {
            current = undefined;
            continue;
        }

        current = blocks[line] = [];
    }

    return blocks;
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('packRawAtlas', () => {
    it('packs the same input to the same atlas, run twice and in any order', async () => {
        const matches = await matchesOf('sequence', 'bg');
        const first = await packRawAtlas('bg', matches, nodeBackend);
        const second = await packRawAtlas('bg', [...matches].reverse(), nodeBackend);

        expect(second.text).toBe(first.text);
        expect(second.pages.map((page) => page.page)).toEqual(first.pages.map((page) => page.page));
        expect(first.pages.map((page) => page.name)).toEqual(['bg.png']);
    });

    it('writes the same atlas text for every fixture on every run of the Node backend', async () => {
        const first = await loadAll(nodeBackend);
        const second = await loadAll(nodeBackend);

        expect(Object.keys(first)).toHaveLength(9);
        for (const key of Object.keys(first)) expect(second[key].text).toBe(first[key].text);
    });

    it('trims a region but never a mesh', async () => {
        const { text } = await packRawAtlas('bg', await matchesOf('flat', 'bg'), nodeBackend);
        const regions = regionsOf(text);

        expect(regions.bg).toContain('offsets:1,1,16,10');
        expect(regions.bg).toContain('bounds:2,2,14,8');
        expect(regions.cloth.some((line) => line.startsWith('offsets:'))).toBe(false);
        expect(regions.cloth.find((line) => line.startsWith('bounds:'))).toMatch(/,9,7$/);
    });

    it('gives an image too large for a page a page of its own, and reports it', async () => {
        const atlas = await packRawAtlas('big', await matchesOf('oversized', 'big'), nodeBackend);

        expect(atlas.oversized).toEqual([{ region: 'wide', width: 2100, height: 6, room: 2044 }]);
        expect(atlas.pages.map((page) => [page.name, page.rects.map((rect) => rect.name)])).toEqual(
            [
                ['big.png', ['b', 'a']],
                ['big-1.png', ['wide']],
            ],
        );
        expect(atlas.pages[1]).toMatchObject({ width: 2102, height: 8 });
    });

    it('shrinks a layout made at full size, so every scale has the same pages', async () => {
        const layout = await layoutRawAtlas(await matchesOf('sequence', 'bg'), nodeBackend);
        const full = await renderRawAtlas('bg', layout, nodeBackend);
        const half = await renderRawAtlas('bg@0.5x', layout, nodeBackend, { scale: 0.5 });
        const names = (atlas: typeof full) =>
            atlas.pages.map((page) => page.rects.map((r) => r.name));

        expect(half.pages.map((page) => page.name)).toEqual(['bg@0.5x.png']);
        expect(names(half)).toEqual(names(full));
        expect(half.pages[0].rects[0].x).toBe(Math.round(full.pages[0].rects[0].x / 2));
        expect(half.pages[0].width).toBeLessThan(full.pages[0].width);
    });

    it('packs nothing to no pages and no text', async () => {
        expect(await packRawAtlas('root', [], nodeBackend)).toEqual({
            text: '',
            pages: [],
            oversized: [],
        });
    });

    it('takes page names and the legacy format from its options', async () => {
        const atlas = await packRawAtlas('big', await matchesOf('oversized', 'big'), nodeBackend, {
            atlasFormat: 'legacy',
            pageName: (name, index) => (index === 0 ? `${name}.png` : `${name}${index + 1}.png`),
        });

        expect(atlas.pages.map((page) => page.name)).toEqual(['big.png', 'big2.png']);
        expect(atlas.text).toContain('\nbig2.png\nsize: 2102,8\nformat: RGBA8888\n');
        expect(atlas.text).toContain('  rotate: false\n');
    });

    it('says which image it could not read', async () => {
        const broken: RawFile = {
            path: 'img/x.png',
            size: 3,
            stamp: '',
            read: async () => new Uint8Array(3),
        };

        await expect(
            packRawAtlas('x', [{ region: 'x', file: broken, mesh: false }], nodeBackend),
        ).rejects.toThrow('"img/x.png" for region "x"');
    });

    it.each([
        {
            name: 'packRawAtlas',
            pack: (matches: RegionMatch[], backend: ImageBackend<number, never>) =>
                packRawAtlas('x', matches, backend),
        },
        { name: 'layoutRawAtlas', pack: layoutRawAtlas<number, never> },
    ])('$name frees every image it decoded when another will not decode', async ({ pack }) => {
        const file = (path: string): RawFile => ({
            path,
            size: 1,
            stamp: '',
            read: async () => new Uint8Array(1),
        });
        const decoded: string[] = [];
        const released: number[] = [];
        const backend: ImageBackend<number, never> = {
            async decode(_bytes, path) {
                if (path === 'img/broken.png') throw new Error('not an image');
                // The rest finish after the failure, so a pack that stops at it misses them.
                await new Promise((done) => setTimeout(done, 5));
                return decoded.push(path) - 1;
            },
            size: () => ({ width: 8, height: 8 }),
            // An image whose pixels cannot be read is freed too.
            async pixels(image) {
                if (decoded[image] === 'img/c.png') throw new Error('no pixels');
                return new Uint8Array(8 * 8 * 4).fill(255);
            },
            compose: async () => {
                throw new Error('nothing is drawn');
            },
            release: (image) => released.push(image),
        };
        const matches = ['a', 'broken', 'b', 'c'].map((region) => ({
            region,
            file: file(`img/${region}.png`),
            mesh: false,
        }));

        await expect(pack(matches, backend)).rejects.toThrow(
            '"img/broken.png" for region "broken"',
        );
        expect(decoded).toHaveLength(3);
        expect([...released].sort()).toEqual([0, 1, 2]);
    });

    it("gives Spine every frame of a sequence, so it reads Cloak and Dagger's bg", async () => {
        const files = fixtureFiles('sequence');
        const [unit] = findRawSpines(files);
        const { skeleton, atlas } = await loadRawSpine(unit, files, nodeBackend);
        const data = new SkeletonJson(
            new AtlasAttachmentLoader(new TextureAtlas(atlas.text)),
        ).readSkeletonData(skeleton as object);

        expect(data.findSlot('char_hooded_dagger')).toBeTruthy();
        expect(new TextureAtlas(atlas.text).findRegion('hooded_dagger/frame_12')).toBeTruthy();
    });
});

describe('trimCache', () => {
    /** The Node backend, counting the images whose pixels it is asked for, by path. */
    function countingBackend() {
        const paths = new Map<unknown, string>();
        const read: string[] = [];
        const backend: typeof nodeBackend = {
            ...nodeBackend,
            async decode(bytes, path) {
                const image = await nodeBackend.decode(bytes, path);

                paths.set(image, path);
                return image;
            },
            async pixels(image) {
                read.push(paths.get(image)!);
                return nodeBackend.pixels(image);
            },
        };

        return { backend, read };
    }

    function mapCache() {
        const boxes = new Map<string, ImageBox | null>();
        const cache: TrimCache = {
            get: async (key) => boxes.get(key),
            set: (key, box) => void boxes.set(key, box),
        };

        return { boxes, cache };
    }

    const restamp = (matches: RegionMatch[], path: string) =>
        matches.map((match) =>
            match.file.path.endsWith(path)
                ? { ...match, file: { ...match.file, stamp: `${match.file.stamp}+` } }
                : match,
        );

    it('reads no pixels on a warm cache, and packs the same pages and text', async () => {
        const matches = await matchesOf('flat', 'bg');
        const plain = await packRawAtlas('bg', matches, nodeBackend);
        const { boxes, cache } = mapCache();
        const cold = countingBackend();
        const first = await packRawAtlas('bg', matches, cold.backend, { trimCache: cache });
        const warm = countingBackend();
        const second = await packRawAtlas('bg', matches, warm.backend, { trimCache: cache });

        expect(cold.read.length).toBeGreaterThan(0);
        expect(boxes.size).toBe(cold.read.length);
        expect(warm.read).toEqual([]);

        for (const atlas of [first, second]) {
            expect(atlas.text).toBe(plain.text);
            expect(atlas.pages.map((page) => page.page)).toEqual(
                plain.pages.map((page) => page.page),
            );
        }
    });

    it('keys a box by path, size, stamp and alpha threshold', async () => {
        const matches = await matchesOf('flat', 'bg');
        const { boxes, cache } = mapCache();

        await layoutRawAtlas(matches, nodeBackend, { trimCache: cache });

        const bg = matches.find((match) => match.region === 'bg')!.file;

        expect(boxes.get(rawTrimKey(bg, 0))).toEqual({ x: 1, y: 1, width: 14, height: 8 });
        expect(rawTrimKey(bg, 0)).toBe(`${bg.path}|${bg.size}|${bg.stamp}|0`);

        const trimmed = boxes.size;
        const other = countingBackend();

        await layoutRawAtlas(matches, other.backend, { trimCache: cache, alphaThreshold: 1 });
        expect(other.read).toHaveLength(trimmed);
    });

    it('reads an image again once its stamp changes', async () => {
        const matches = await matchesOf('flat', 'bg');
        const { cache } = mapCache();

        await layoutRawAtlas(matches, nodeBackend, { trimCache: cache });

        const { backend, read } = countingBackend();

        await layoutRawAtlas(restamp(matches, '/bg.png'), backend, { trimCache: cache });
        expect(read.map((path) => path.split('/').pop())).toEqual(['bg.png']);
    });

    it('packs as without a cache when the cache throws or rejects', async () => {
        const matches = await matchesOf('flat', 'bg');
        const plain = await packRawAtlas('bg', matches, nodeBackend);
        const caches: TrimCache[] = [
            {
                get: () => {
                    throw new Error('gone');
                },
                set: () => {
                    throw new Error('gone');
                },
            },
            {
                get: () => Promise.reject(new Error('gone')),
                set: () => Promise.reject(new Error('gone')),
            },
        ];

        for (const trimCache of caches) {
            const { backend, read } = countingBackend();
            const atlas = await packRawAtlas('bg', matches, backend, { trimCache });

            expect(atlas.text).toBe(plain.text);
            expect(read.length).toBeGreaterThan(0);
        }
    });

    it('ignores a cached box that does not fit the image', async () => {
        const matches = await matchesOf('flat', 'bg');
        const plain = await packRawAtlas('bg', matches, nodeBackend);
        const trimCache: TrimCache = {
            get: () => ({ x: 0, y: 0, width: 4096, height: 4096 }),
            set: () => {},
        };

        expect((await packRawAtlas('bg', matches, nodeBackend, { trimCache })).text).toBe(
            plain.text,
        );
    });

    it('is never asked about a mesh, or with trimming off', async () => {
        const matches = await matchesOf('flat', 'bg');
        const asked: string[] = [];
        const trimCache: TrimCache = {
            get: (key) => void asked.push(key),
            set: () => {},
        };

        expect(matches.some((match) => match.mesh)).toBe(true);
        await layoutRawAtlas(matches, nodeBackend, { trimCache });
        for (const match of matches.filter((m) => m.mesh)) {
            expect(asked).not.toContain(rawTrimKey(match.file, 0));
        }

        asked.length = 0;
        await layoutRawAtlas(matches, nodeBackend, { trimCache, allowTrim: false });
        expect(asked).toEqual([]);
    });
});

describe('evenSize', () => {
    /** Each page's `size:` line, in order. */
    const sizeLines = (text: string) =>
        [...text.matchAll(/^size:(\d+),(\d+)$/gm)].map(([, width, height]) => ({
            width: Number(width),
            height: Number(height),
        }));
    const odd = (size: { width: number; height: number }) =>
        (size.width % 2) + (size.height % 2) > 0;

    it('rounds every page side up to even, and changes nothing without it', async () => {
        // Padding 3 leaves odd page sides in the fixtures, the oversized page among them.
        const plain = await loadAll(nodeBackend, { padding: 3 });
        const even = await loadAll(nodeBackend, { padding: 3, evenSize: true });
        const unset = await loadAll(nodeBackend, { padding: 3, evenSize: false });

        expect(Object.values(plain).some(({ sizes }) => sizes.some(odd))).toBe(true);
        expect(Object.keys(even)).toEqual(Object.keys(plain));

        for (const key of Object.keys(plain)) {
            expect(unset[key].text, key).toBe(plain[key].text);
            expect(even[key].sizes.some(odd), key).toBe(false);
            expect(sizeLines(even[key].text), key).toEqual(even[key].sizes);

            for (const [index, size] of even[key].sizes.entries()) {
                const before = plain[key].sizes[index];
                const { width, height } = await sharp(even[key].pages[index]).metadata();

                expect({ width, height }, key).toEqual(size);
                expect(size.width - before.width, key).toBe(before.width % 2);
                expect(size.height - before.height, key).toBe(before.height % 2);
            }

            // Regions keep their places: only the page `size:` lines differ.
            const strip = (text: string) => text.replace(/^size:.*$/gm, '');

            expect(strip(even[key].text), key).toBe(strip(plain[key].text));
        }
    });

    it('rounds the pages of a smaller scale too', async () => {
        const matches = await matchesOf('sequence', 'bg');
        const layout = await layoutRawAtlas(matches, nodeBackend, { padding: 3, evenSize: true });

        try {
            for (const scale of [1, 0.7, 0.5]) {
                const { text, pages } = await renderRawAtlas('bg', layout, nodeBackend, { scale });

                expect(pages.some(odd)).toBe(false);
                expect(sizeLines(text)).toEqual(
                    pages.map(({ width, height }) => ({ width, height })),
                );
            }
        } finally {
            releaseRawAtlas(layout, nodeBackend);
        }
    });
});

describe('browser backend', () => {
    async function browserBackendOnFakes() {
        const fakes = fakeCanvasGlobals();

        vi.stubGlobal('createImageBitmap', fakes.createImageBitmap);
        vi.stubGlobal('OffscreenCanvas', fakes.OffscreenCanvas);

        const { browserBackend } = await import('../../src/raw/browser.js');

        return { browserBackend, fakes };
    }

    it.each([{}, { evenSize: true, padding: 3 }])(
        'writes the atlas text the Node backend writes, and draws the same pages (%o)',
        async (options) => {
            const { browserBackend, fakes } = await browserBackendOnFakes();
            const browser = await loadAll(browserBackend as never, options);
            const node = await loadAll(nodeBackend, options);

            for (const key of Object.keys(node)) {
                expect(browser[key].text, key).toBe(node[key].text);

                for (const [index, png] of node[key].pages.entries()) {
                    const canvas = browser[key].pages[index] as unknown as {
                        data: Uint8ClampedArray;
                    };

                    expect(
                        Buffer.from(canvas.data).equals(Buffer.from((await pngPixels(png)).data)),
                        key,
                    ).toBe(true);
                }
            }

            // Every decoded image is closed once its pages are drawn.
            expect(fakes.decoded.every((bitmap) => bitmap.closed)).toBe(true);
        },
    );

    it('turns a rotated region the way sharp does', async () => {
        const { browserBackend } = await browserBackendOnFakes();
        const png = await sharp({
            create: {
                width: 3,
                height: 2,
                channels: 4,
                background: { r: 0, g: 0, b: 0, alpha: 0 },
            },
        })
            .composite([
                {
                    input: Buffer.from([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255]),
                    raw: { width: 3, height: 1, channels: 4 },
                    left: 0,
                    top: 0,
                },
            ])
            .png()
            .toBuffer();
        const placement = { x: 1, y: 1, crop: { x: 0, y: 0, width: 3, height: 2 }, rotated: true };
        const fromNode = await nodeBackend.compose(4, 5, [
            { ...placement, image: await nodeBackend.decode(png, 'x.png') },
        ]);
        const fromBrowser = (await browserBackend.compose(4, 5, [
            { ...placement, image: await browserBackend.decode(png, 'x.png') },
        ])) as unknown as { data: Uint8ClampedArray };

        expect(
            Buffer.from(fromBrowser.data).equals(Buffer.from((await pngPixels(fromNode)).data)),
        ).toBe(true);
    });
});
