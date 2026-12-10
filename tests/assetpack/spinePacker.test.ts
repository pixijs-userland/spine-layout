import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { AssetPack, type AssetPipe } from '@assetpack/core';
import { mipmap } from '@assetpack/core/image';
import { spineAtlasMipmap } from '@assetpack/core/spine';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { spinePacker } from '../../src/assetpack/index.js';
import { FIXTURES } from '../raw/helpers.js';

const made: string[] = [];

afterEach(() => {
    for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function run(entry: string, pipes: AssetPipe<any>[]): Promise<string> {
    const output = mkdtempSync(join(tmpdir(), 'spine-packer-out-'));

    made.push(output);
    await new AssetPack({ entry, output, cache: false, logLevel: 'none', pipes }).run();

    return output;
}

type PageSize = { atlas: string; page: string; line: string; image: string };

/** Every page of every atlas under `dir`: its `size:` line beside the size of its image. */
async function pageSizes(dir: string): Promise<PageSize[]> {
    const sizes: PageSize[] = [];
    const files = (readdirSync(dir, { recursive: true }) as string[]).sort();

    for (const atlas of files.filter((file) => file.endsWith('.atlas'))) {
        const lines = readFileSync(join(dir, atlas), 'utf8').split('\n');

        for (const [index, page] of lines.entries()) {
            if (!page.endsWith('.png')) continue;

            const { width, height } = await sharp(join(dir, dirname(atlas), page)).metadata();

            sizes.push({
                atlas,
                page,
                line: lines[index + 1].replace(/^size:\s?/, '').replace(/\s/g, ''),
                image: `${width},${height}`,
            });
        }
    }

    return sizes;
}

const even = (size: string) => size.split(',').every((side) => Number(side) % 2 === 0);

describe('spinePacker evenSize', () => {
    // Padding 1 gives the oversized fixture pages with odd sides.
    const fixture = join(FIXTURES, 'oversized');

    it('is passed through spineAtlas: even pages at every rung, each the size its atlas says', async () => {
        const resolutionOptions = { resolutions: { default: 1, low: 0.5 } };
        const plain = await pageSizes(
            await run(fixture, [spinePacker({ spineAtlas: { padding: 1 }, resolutionOptions })]),
        );
        const sizes = await pageSizes(
            await run(fixture, [
                spinePacker({ spineAtlas: { padding: 1, evenSize: true }, resolutionOptions }),
            ]),
        );

        expect(plain.some(({ line }) => !even(line))).toBe(true);
        expect(sizes.map(({ atlas, page }) => [atlas, page])).toEqual(
            plain.map(({ atlas, page }) => [atlas, page]),
        );
        expect(sizes.some(({ atlas }) => atlas.includes('@0.5x'))).toBe(true);

        for (const size of sizes) {
            expect(size.line, size.page).toBe(size.image);
            expect(even(size.line), size.page).toBe(true);
        }
    });

    it("keeps a halved page the size its atlas says through AssetPack's spine mipmap", async () => {
        // An atlas packed at 1x, then halved by `spineAtlasMipmap` (the `size:` line, rounded
        // down) and `mipmap` (the image, rounded to nearest).
        const halved = async (evenSize: boolean) => {
            const packed = await run(fixture, [
                spinePacker({ spineAtlas: { padding: 1, evenSize } }),
            ]);
            const entry = mkdtempSync(join(tmpdir(), 'spine-packer-in-'));

            made.push(entry);
            rmSync(join(packed, 'spine', 'big.json'));
            cpSync(packed, entry, { recursive: true });

            return pageSizes(await run(entry, [spineAtlasMipmap(), mipmap()]));
        };
        const odd = (await halved(false)).filter(({ atlas }) => atlas.includes('@0.5x'));
        const fixed = (await halved(true)).filter(({ atlas }) => atlas.includes('@0.5x'));

        expect(odd.length).toBeGreaterThan(0);
        expect(odd.some(({ line, image }) => line !== image)).toBe(true);
        expect(fixed).toHaveLength(odd.length);

        for (const size of fixed) expect(size.line, size.page).toBe(size.image);
    });
});
